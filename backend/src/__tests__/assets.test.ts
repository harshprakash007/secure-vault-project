import { afterAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import http from 'http';
import request from 'supertest';
import { createApp } from '../app';
import dbClient from '../config/db';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { burnDelayFor } from '../config/env';
import { sweepExpiredAssets } from '../services/assetService';
import s3Client from '../utils/s3';
import {
    TestUser,
    closeConnections,
    confirmBody,
    createLoggedInUser,
    objectExists,
    randomVerifier,
    sendUnconfirmed,
    uploadFile,
} from './helpers';

vi.mock('../utils/mailer');

// One real server for the whole file, so parallel requests behave as they do in production.
const app = http.createServer(createApp({ rateLimits: false })).listen(0);

afterAll(async () => {
    app.close();
    await closeConnections();
});

const download = (user: TestUser, id: string, verifier: string) =>
    user.agent.post(`/api/assets/download/${id}`).send({ access_verifier: verifier });

describe('upload and download', () => {
    it('stores the encrypted bytes and hands them back once to the owner', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);

        const granted = await download(user, file.id, file.verifier).expect(200);
        const fetched = await fetch(granted.body.downloadUrl);
        expect(fetched.status).toBe(200);
        expect(Buffer.from(await fetched.arrayBuffer()).equals(file.content)).toBe(true);
        expect(granted.body.encrypted_filename).toBe(file.encryptedName);
        expect(granted.body.filename_iv).toMatch(/^[0-9a-f]{24}$/);
    });

    it('requires a session', async () => {
        expect((await request(app).get('/api/assets/index')).status).toBe(401);
        expect((await request(app).get('/api/assets/presigned-url').query({ size_bytes: 100 })).status).toBe(401);
    });
});

describe('the server never learns the passphrase', () => {
    it('refuses the old request shape that sent the PIN', async () => {
        const user = await createLoggedInUser(app);
        const res = await user.agent.post('/api/assets/confirm-upload').send({
            pin: '1234', iv: 'aa', salt: 'bb', original_filename: 'x.txt', storage_key: 'k',
        });
        expect(res.status).toBe(400);
    });

    it('stores only a hash of the verifier, and never shows it or the storage key to the client', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);

        const row = await dbClient.vaultAsset.findUnique({ where: { id: file.id } });
        expect(row).not.toBeNull();
        expect(JSON.stringify(row)).not.toContain(file.verifier);
        expect(row!.access_verifier_hash).toBe(crypto.createHash('sha256').update(file.verifier).digest('hex'));

        const listed = await user.agent.get('/api/assets/index').expect(200);
        const text = JSON.stringify(listed.body);
        expect(listed.body.assets).toHaveLength(1);
        expect(text).not.toContain('access_verifier_hash');
        expect(text).not.toContain(row!.access_verifier_hash);
        expect(text).not.toContain(file.storageKey);
    });
});

describe('only the owner can try a download', () => {
    it('another logged-in user gets 404 and cannot use up the attempts', async () => {
        const owner = await createLoggedInUser(app);
        const attacker = await createLoggedInUser(app);
        const file = await uploadFile(owner);

        for (let i = 0; i < 5; i++) {
            const res = await download(attacker, file.id, randomVerifier());
            expect(res.status).toBe(404);
        }
        const row = await dbClient.vaultAsset.findUnique({ where: { id: file.id } });
        expect(row!.failed_attempts).toBe(0);
        expect(await objectExists(file.storageKey)).toBe(true);

        await download(owner, file.id, file.verifier).expect(200);
    });

    it('another user cannot delete the file or create a share link for it', async () => {
        const owner = await createLoggedInUser(app);
        const attacker = await createLoggedInUser(app);
        const file = await uploadFile(owner);

        expect((await attacker.agent.delete(`/api/assets/${file.id}`)).status).toBe(404);
        expect((await attacker.agent.post('/api/assets/ticket').send({ asset_id: file.id })).status).toBe(404);
        expect(await objectExists(file.storageKey)).toBe(true);
    });
});

describe('wrong passphrase attempts', () => {
    it('destroys the file after 3 wrong attempts', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);

        expect((await download(user, file.id, randomVerifier())).status).toBe(401);
        expect((await download(user, file.id, randomVerifier())).status).toBe(401);
        const third = await download(user, file.id, randomVerifier());
        expect(third.status).toBe(403);

        expect(await dbClient.vaultAsset.findUnique({ where: { id: file.id } })).toBeNull();
        expect(await objectExists(file.storageKey)).toBe(false);
        expect((await download(user, file.id, file.verifier)).status).toBe(404);
    });

    it('still allows the right passphrase on the third attempt', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        await download(user, file.id, randomVerifier()).expect(401);
        await download(user, file.id, randomVerifier()).expect(401);
        await download(user, file.id, file.verifier).expect(200);
    });

    it('25 wrong guesses sent at the same time get exactly 3 checks', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);

        const responses = await Promise.all(
            Array.from({ length: 25 }, () => download(user, file.id, randomVerifier()))
        );
        const stillHadAttempts = responses.filter(r => r.status === 401).length;
        const usedLastAttempt = responses.filter(
            r => r.status === 403 && String(r.body.fault).includes('third wrong try')
        ).length;

        expect(stillHadAttempts).toBe(2);
        expect(usedLastAttempt).toBe(1);
        expect(await objectExists(file.storageKey)).toBe(false);
    });
});

describe('burn after reading', () => {
    it('grants exactly one download, even to 10 requests sent at the same time', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);

        const responses = await Promise.all(
            Array.from({ length: 10 }, () => download(user, file.id, file.verifier))
        );
        expect(responses.filter(r => r.status === 200)).toHaveLength(1);
        expect(responses.filter(r => r.status === 410)).toHaveLength(9);
    });

    it('a second download after the first is refused, and the file leaves the list', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        await download(user, file.id, file.verifier).expect(200);
        await download(user, file.id, file.verifier).expect(410);
        const listed = await user.agent.get('/api/assets/index').expect(200);
        expect(listed.body.assets).toHaveLength(0);
    });

    it('the destruction is scheduled in the database, so a fresh process carries it out', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        await download(user, file.id, file.verifier).expect(200);

        await sweepExpiredAssets();
        expect(await objectExists(file.storageKey)).toBe(true);

        // Pretend the 5 minutes have passed.
        await dbClient.vaultAsset.update({ where: { id: file.id }, data: { burn_after: new Date(Date.now() - 1000) } });
        await sweepExpiredAssets();

        expect(await dbClient.vaultAsset.findUnique({ where: { id: file.id } })).toBeNull();
        expect(await objectExists(file.storageKey)).toBe(false);
    });

    it('destroys files older than 24 hours, at download time and in the sweep', async () => {
        const user = await createLoggedInUser(app);
        const first = await uploadFile(user);
        const second = await uploadFile(user);
        const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
        await dbClient.vaultAsset.updateMany({
            where: { id: { in: [first.id, second.id] } },
            data: { uploaded_at: dayAgo },
        });

        expect((await download(user, first.id, first.verifier)).status).toBe(410);
        expect(await objectExists(first.storageKey)).toBe(false);

        await sweepExpiredAssets();
        expect(await objectExists(second.storageKey)).toBe(false);
    });
});

describe('file names and other input', () => {
    it('stores the file name only in encrypted form, and refuses a plain or malformed one', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        const row = await dbClient.vaultAsset.findUnique({ where: { id: file.id } });
        expect(row!.encrypted_filename).toBe(file.encryptedName);
        expect(Object.keys(row!)).not.toContain('original_filename');

        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 64 }).expect(200);
        await fetch(presigned.body.uploadUrl, {
            method: 'PUT', body: crypto.randomBytes(64), headers: { 'Content-Type': 'application/octet-stream' },
        });
        for (const badName of ['secret-plan.pdf', '', 'zz', 'a'.repeat(5000), undefined]) {
            const res = await user.agent.post('/api/assets/confirm-upload').send({
                ...confirmBody(presigned.body.storageKey),
                encrypted_filename: badName,
            });
            expect(res.status).toBe(400);
        }
        await user.agent.post('/api/assets/confirm-upload').send(confirmBody(presigned.body.storageKey)).expect(201);
    });

    it('rejects malformed ids and verifiers with 4xx, never 500', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        expect((await download(user, 'not-a-uuid', file.verifier)).status).toBe(404);
        expect((await download(user, file.id, '1234')).status).toBe(400);
        expect((await user.agent.post(`/api/assets/download/${file.id}`).send({})).status).toBe(400);
        expect((await user.agent.delete('/api/assets/not-a-uuid')).status).toBe(404);
        await download(user, file.id, file.verifier).expect(200);
    });
});

describe('share tickets', () => {
    it('lets someone without an account download once with the right verifier', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);
        const ticket = await owner.agent.post('/api/assets/ticket').send({ asset_id: file.id, valid_hours: 2 }).expect(201);
        const ticketId = ticket.body.ticket_id;

        const params = await request(app).get(`/api/assets/ticket/${ticketId}`).expect(200);
        expect(params.body.crypto_salt).toMatch(/^[0-9a-f]{32}$/);
        expect(JSON.stringify(params.body)).not.toContain('access_verifier');

        const wrong = await request(app).post(`/api/assets/ticket/download/${ticketId}`).send({ access_verifier: randomVerifier() });
        expect(wrong.status).toBe(401);

        const granted = await request(app)
            .post(`/api/assets/ticket/download/${ticketId}`)
            .send({ access_verifier: file.verifier })
            .expect(200);
        const fetched = await fetch(granted.body.downloadUrl);
        expect(Buffer.from(await fetched.arrayBuffer()).equals(file.content)).toBe(true);

        const second = await request(app).post(`/api/assets/ticket/download/${ticketId}`).send({ access_verifier: file.verifier });
        expect(second.status).toBe(410);
    });

    it('refuses an expired ticket and validates valid_hours', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);

        for (const hours of [-1, 0, 25, 'two']) {
            const bad = await owner.agent.post('/api/assets/ticket').send({ asset_id: file.id, valid_hours: hours });
            expect(bad.status).toBe(400);
        }

        const ticket = await owner.agent.post('/api/assets/ticket').send({ asset_id: file.id }).expect(201);
        await dbClient.accessTicket.update({
            where: { id: ticket.body.ticket_id },
            data: { valid_until: new Date(Date.now() - 1000) },
        });
        const res = await request(app)
            .post(`/api/assets/ticket/download/${ticket.body.ticket_id}`)
            .send({ access_verifier: file.verifier });
        expect(res.status).toBe(404);
        expect((await request(app).get(`/api/assets/ticket/${ticket.body.ticket_id}`)).status).toBe(404);
    });
});

describe('share tickets under load', () => {
    it('30 ticket requests at the same time still make at most 10', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);
        // Each asks for a different lifetime, so each needs a ticket of its own.
        const responses = await Promise.all(Array.from({ length: 30 }, (_, i) =>
            owner.agent.post('/api/assets/ticket').send({ asset_id: file.id, valid_hours: 1 + i / 10 })));
        expect(responses.filter(r => r.status === 201)).toHaveLength(10);
        expect(responses.filter(r => r.status === 409)).toHaveLength(20);
    });

    it('10 downloads through tickets at the same time get exactly one file', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);
        const tickets = await Promise.all([1, 2].map(hours =>
            owner.agent.post('/api/assets/ticket').send({ asset_id: file.id, valid_hours: hours }).expect(201)));
        const responses = await Promise.all(Array.from({ length: 10 }, (_, i) =>
            request(app).post(`/api/assets/ticket/download/${tickets[i % 2].body.ticket_id}`)
                .send({ access_verifier: file.verifier })));
        expect(responses.filter(r => r.status === 200)).toHaveLength(1);
        expect(responses.filter(r => r.status === 410)).toHaveLength(9);
    });

    it('no ticket can be made for a file that was already downloaded', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);
        await download(owner, file.id, file.verifier).expect(200);
        expect((await owner.agent.post('/api/assets/ticket').send({ asset_id: file.id })).status).toBe(404);
    });
});

describe('links do not work longer than they should', () => {
    const lifetimeOf = (url: string): number => Number(new URL(url).searchParams.get('X-Amz-Expires'));

    it('upload links last 15 minutes; download links as long as the file has left', async () => {
        const user = await createLoggedInUser(app);
        const single = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 64 }).expect(200);
        expect(lifetimeOf(single.body.uploadUrl)).toBe(15 * 60);
        const large = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 9 * 1024 * 1024 }).expect(200);
        const parts = await user.agent.post('/api/assets/upload-parts')
            .send({ storage_key: large.body.storageKey, part_numbers: [1] }).expect(200);
        expect(lifetimeOf(parts.body.urls[1])).toBe(15 * 60);

        const file = await uploadFile(user);
        const granted = await download(user, file.id, file.verifier).expect(200);
        expect(lifetimeOf(granted.body.downloadUrl)).toBe(5 * 60);
        expect(granted.body.seconds_left).toBe(5 * 60);
        const row = await dbClient.vaultAsset.findUniqueOrThrow({ where: { id: file.id } });
        expect(row.burn_after!.getTime() - Date.now()).toBeLessThanOrEqual(5 * 60 * 1000);
    });

    it('a large file gets time to arrive on a slow line', () => {
        expect(burnDelayFor(1000)).toBe(5 * 60 * 1000);
        expect(burnDelayFor(2_000_000_000)).toBe(4000 * 1000);
    });

    it('a ticket never outlives its file, and asking again gives the same one', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);
        const uploadedAt = new Date(Date.now() - 23 * 60 * 60 * 1000);
        await dbClient.vaultAsset.update({ where: { id: file.id }, data: { uploaded_at: uploadedAt } });
        const ask = () => owner.agent.post('/api/assets/ticket').send({ asset_id: file.id }).expect(201);
        const first = (await ask()).body;
        expect(new Date(first.valid_until).getTime()).toBe(uploadedAt.getTime() + 24 * 60 * 60 * 1000);
        for (let i = 0; i < 12; i++) {
            expect((await ask()).body.ticket_id).toBe(first.ticket_id);
        }
    });

    it('a dead share link says so before asking for the passphrase', async () => {
        const owner = await createLoggedInUser(app);
        const file = await uploadFile(owner);
        const { ticket_id } = (await owner.agent.post('/api/assets/ticket').send({ asset_id: file.id }).expect(201)).body;
        await request(app).get(`/api/assets/ticket/${ticket_id}`).expect(200);
        await download(owner, file.id, file.verifier).expect(200);
        await request(app).get(`/api/assets/ticket/${ticket_id}`).expect(410);
    });
});

describe('the sweep', () => {
    it('removes a file locked by wrong passphrases, and keeps the record while storage is failing', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        await dbClient.vaultAsset.update({ where: { id: file.id }, data: { failed_attempts: 3 } });

        const realSend = s3Client.send.bind(s3Client) as (command: unknown) => Promise<unknown>;
        const broken = vi.spyOn(s3Client, 'send').mockImplementation((async (command: unknown) => {
            if (command instanceof DeleteObjectCommand && command.input.Key === file.storageKey) {
                throw new Error('storage is down');
            }
            return realSend(command);
        }) as never);
        await sweepExpiredAssets();
        broken.mockRestore();
        expect(await dbClient.vaultAsset.count({ where: { id: file.id } })).toBe(1);

        await sweepExpiredAssets();
        expect(await dbClient.vaultAsset.count({ where: { id: file.id } })).toBe(0);
        expect(await objectExists(file.storageKey)).toBe(false);
    });
});

describe('deleting', () => {
    it('removes the stored object as well as the record', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user);
        await user.agent.delete(`/api/assets/${file.id}`).expect(200);
        expect(await objectExists(file.storageKey)).toBe(false);
        expect(await dbClient.vaultAsset.findUnique({ where: { id: file.id } })).toBeNull();
    });

    it('deleting the account removes its stored objects', async () => {
        const user = await createLoggedInUser(app, 'google');
        const file = await uploadFile(user);
        const unfinished = await sendUnconfirmed(user);
        await user.agent.delete('/api/identity/account').expect(200);
        expect(await objectExists(file.storageKey)).toBe(false);
        expect(await objectExists(unfinished)).toBe(false);
    });
});
