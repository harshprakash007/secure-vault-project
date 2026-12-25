import { afterAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import http from 'http';
import { createApp } from '../app';
import dbClient from '../config/db';
import { sweepOrphanObjects, sweepReservations } from '../services/assetService';
import {
    TestUser,
    closeConnections,
    confirmBody,
    createLoggedInUser,
    expireReservation,
    objectExists,
    uploadFile,
} from './helpers';

vi.mock('../utils/mailer');

const app = http.createServer(createApp({ rateLimits: false })).listen(0);

afterAll(async () => {
    app.close();
    await closeConnections();
});

const LARGE = 17 * 1024 * 1024 + 12345; // three parts: two full ones and a short last one

const download = (user: TestUser, id: string, verifier: string) =>
    user.agent.post(`/api/assets/download/${id}`).send({ access_verifier: verifier });

describe('upload limits', () => {
    it('refuses to issue a link for a file over the limit', async () => {
        const user = await createLoggedInUser(app);
        const tooBig = Number(process.env.MAX_UPLOAD_BYTES) + 1;
        expect(tooBig).toBeGreaterThan(8 * 1024 * 1024);
        const res = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: tooBig });
        expect(res.status).toBe(413);
    });

    it('rejects a missing or nonsense size', async () => {
        const user = await createLoggedInUser(app);
        for (const size of [undefined, 'abc', -5, 0, 1.5]) {
            const res = await user.agent.get('/api/assets/presigned-url').query(size === undefined ? {} : { size_bytes: size });
            expect(res.status).toBe(400);
        }
    });

    it('storage rejects a body that is bigger than the size the link was issued for', async () => {
        const user = await createLoggedInUser(app);
        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 1000 }).expect(200);

        const put = await fetch(presigned.body.uploadUrl, {
            method: 'PUT',
            body: crypto.randomBytes(50_000),
            headers: { 'Content-Type': 'application/octet-stream' },
        });
        expect(put.ok).toBe(false);
        expect(await objectExists(presigned.body.storageKey)).toBe(false);
    });

    it('cannot confirm an upload that was never sent, or confirm one twice', async () => {
        const user = await createLoggedInUser(app);
        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 1000 }).expect(200);
        const body = confirmBody(presigned.body.storageKey);
        expect((await user.agent.post('/api/assets/confirm-upload').send(body)).status).toBe(400);

        const file = await uploadFile(user);
        const again = await user.agent.post('/api/assets/confirm-upload').send(confirmBody(file.storageKey));
        expect(again.status).toBe(400);
    });

    it("cannot confirm another account's upload", async () => {
        const owner = await createLoggedInUser(app);
        const attacker = await createLoggedInUser(app);
        const presigned = await owner.agent.get('/api/assets/presigned-url').query({ size_bytes: 64 }).expect(200);
        await fetch(presigned.body.uploadUrl, {
            method: 'PUT', body: crypto.randomBytes(64), headers: { 'Content-Type': 'application/octet-stream' },
        });

        const res = await attacker.agent.post('/api/assets/confirm-upload').send(confirmBody(presigned.body.storageKey));
        expect(res.status).toBe(403);
    });

    it('limits how many files one account can hold', async () => {
        const user = await createLoggedInUser(app);
        const limit = Number(process.env.MAX_ASSETS_PER_ACCOUNT);
        for (let i = 0; i < limit; i++) {
            await uploadFile(user, crypto.randomBytes(32));
        }
        const res = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 32 });
        expect(res.status).toBe(409);
    });

    it('removes uploads that were sent to storage but never confirmed', async () => {
        const user = await createLoggedInUser(app);
        const confirmed = await uploadFile(user);

        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 64 }).expect(200);
        await fetch(presigned.body.uploadUrl, {
            method: 'PUT', body: crypto.randomBytes(64), headers: { 'Content-Type': 'application/octet-stream' },
        });
        expect(await objectExists(presigned.body.storageKey)).toBe(true);

        await sweepOrphanObjects(0);
        await sweepReservations();
        expect(await objectExists(presigned.body.storageKey)).toBe(true);

        await expireReservation(presigned.body.storageKey);
        await expireReservation(confirmed.storageKey);
        await sweepReservations();
        expect(await objectExists(presigned.body.storageKey)).toBe(false);
        expect(await objectExists(confirmed.storageKey)).toBe(true);
    });
});

describe('large files are uploaded in parts', () => {
    it('uploads a 17 MB file in three parts and returns exactly the same bytes', async () => {
        const user = await createLoggedInUser(app);
        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: LARGE }).expect(200);
        expect(presigned.body.mode).toBe('multipart');
        expect(presigned.body.partCount).toBe(3);

        const file = await uploadFile(user, crypto.randomBytes(LARGE));
        const granted = await download(user, file.id, file.verifier).expect(200);
        const fetched = Buffer.from(await (await fetch(granted.body.downloadUrl)).arrayBuffer());
        expect(fetched.length).toBe(LARGE);
        expect(fetched.equals(file.content)).toBe(true);
    });

    it('refuses to confirm when a part is missing', async () => {
        const user = await createLoggedInUser(app);
        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: LARGE }).expect(200);
        const { storageKey, partSize } = presigned.body;
        const links = await user.agent.post('/api/assets/upload-parts')
            .send({ storage_key: storageKey, part_numbers: [1] }).expect(200);
        await fetch(links.body.urls[1], { method: 'PUT', body: crypto.randomBytes(partSize) });

        const res = await user.agent.post('/api/assets/confirm-upload').send(confirmBody(storageKey));
        expect(res.status).toBe(400);
        expect(await objectExists(storageKey)).toBe(false);
    });

    it('storage rejects a part of the wrong size', async () => {
        const user = await createLoggedInUser(app);
        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: LARGE }).expect(200);
        const links = await user.agent.post('/api/assets/upload-parts')
            .send({ storage_key: presigned.body.storageKey, part_numbers: [1] }).expect(200);
        const sent = await fetch(links.body.urls[1], { method: 'PUT', body: crypto.randomBytes(1000) });
        expect(sent.ok).toBe(false);
    });

    it('validates part numbers and ownership', async () => {
        const owner = await createLoggedInUser(app);
        const attacker = await createLoggedInUser(app);
        const presigned = await owner.agent.get('/api/assets/presigned-url').query({ size_bytes: LARGE }).expect(200);
        const key = presigned.body.storageKey;

        for (const numbers of [[0], [4], [1.5], ['1'], [], 'all']) {
            const res = await owner.agent.post('/api/assets/upload-parts').send({ storage_key: key, part_numbers: numbers });
            expect(res.status).toBe(400);
        }
        const stolen = await attacker.agent.post('/api/assets/upload-parts').send({ storage_key: key, part_numbers: [1] });
        expect(stolen.status).toBe(403);
    });

    it('limits the total bytes one account can hold', async () => {
        const user = await createLoggedInUser(app);
        await uploadFile(user, crypto.randomBytes(LARGE));
        await uploadFile(user, crypto.randomBytes(LARGE));
        const res = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: LARGE });
        expect(res.status).toBe(409);
        expect(res.body.fault).toContain('in total');
    });

    it('cancels large uploads that were started but never finished', async () => {
        const user = await createLoggedInUser(app);
        const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: LARGE }).expect(200);
        const { storageKey, partSize } = presigned.body;
        const links = await user.agent.post('/api/assets/upload-parts')
            .send({ storage_key: storageKey, part_numbers: [1] }).expect(200);
        await fetch(links.body.urls[1], { method: 'PUT', body: crypto.randomBytes(partSize) });

        await expireReservation(storageKey);
        expect(await sweepReservations()).toBeGreaterThanOrEqual(1);
        expect(await dbClient.uploadReservation.count({ where: { storage_key: storageKey } })).toBe(0);

        const again = await user.agent.post('/api/assets/upload-parts').send({ storage_key: storageKey, part_numbers: [2] });
        expect(again.status).toBe(400);
    });
});

describe('uploads that are never confirmed count too', () => {
    const reserve = (user: TestUser, size: number) =>
        user.agent.get('/api/assets/presigned-url').query({ size_bytes: size }).then(res => res);

    it('an account cannot start more than its limits allow, one by one or all at once', async () => {
        const limit = Number(process.env.MAX_ASSETS_PER_ACCOUNT);
        const byCount = await createLoggedInUser(app);
        const many = await Promise.all(Array.from({ length: limit + 4 }, () => reserve(byCount, 64)));
        expect(many.filter(r => r.status === 200)).toHaveLength(limit);
        expect(many.filter(r => r.status === 409)).toHaveLength(4);

        const bySize = await createLoggedInUser(app); // the test limit is 40 MB
        const large = await Promise.all([1, 2, 3].map(() => reserve(bySize, LARGE)));
        expect(large.map(r => r.status).sort()).toEqual([200, 200, 409]);
    });

    it('a confirmed file is counted once, not once more for its reservation', async () => {
        const user = await createLoggedInUser(app);
        for (let i = 0; i < Number(process.env.MAX_ASSETS_PER_ACCOUNT) - 1; i++) {
            await uploadFile(user, crypto.randomBytes(32));
        }
        expect((await reserve(user, 32)).status).toBe(200);
        expect((await reserve(user, 32)).status).toBe(409);
    });

    it('deleting a file does not free its space while its upload link still works', async () => {
        const user = await createLoggedInUser(app);
        for (let i = 0; i < Number(process.env.MAX_ASSETS_PER_ACCOUNT); i++) {
            const file = await uploadFile(user, crypto.randomBytes(32));
            await user.agent.delete(`/api/assets/${file.id}`).expect(200);
        }
        expect((await reserve(user, 32)).status).toBe(409);
    });

    it('cancelling a large upload frees its space at once, and storage takes no more parts', async () => {
        const user = await createLoggedInUser(app);
        const [first] = [await reserve(user, LARGE), await reserve(user, LARGE)];
        expect((await reserve(user, LARGE)).status).toBe(409);
        const { storageKey, partSize } = first.body;
        const links = await user.agent.post('/api/assets/upload-parts')
            .send({ storage_key: storageKey, part_numbers: [1] }).expect(200);

        const stranger = await createLoggedInUser(app);
        await stranger.agent.post('/api/assets/cancel-upload').send({ storage_key: storageKey }).expect(200);
        expect((await reserve(user, LARGE)).status).toBe(409);

        await user.agent.post('/api/assets/cancel-upload').send({ storage_key: storageKey }).expect(200);
        const late = await fetch(links.body.urls[1], { method: 'PUT', body: crypto.randomBytes(partSize) });
        expect(late.ok).toBe(false);
        expect((await reserve(user, LARGE)).status).toBe(200);
    });

    it('cancelling after the file was recorded leaves the file alone', async () => {
        const user = await createLoggedInUser(app);
        const file = await uploadFile(user, crypto.randomBytes(LARGE));
        await user.agent.post('/api/assets/cancel-upload').send({ storage_key: file.storageKey }).expect(200);
        expect(await objectExists(file.storageKey)).toBe(true);
    });

    it('counts totals beyond 2 GB correctly', async () => {
        const user = await createLoggedInUser(app);
        for (const n of [1, 2]) {
            await dbClient.vaultAsset.create({
                data: {
                    owner_id: user.id, s3_object_key: `huge-${n}-${crypto.randomUUID()}`,
                    size_bytes: 2_000_000_000, crypto_iv: '', crypto_salt: '',
                },
            });
        }
        const res = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: 1000 });
        expect(res.status).toBe(409);
        expect(res.body.fault).toContain('in total');
    });
});
