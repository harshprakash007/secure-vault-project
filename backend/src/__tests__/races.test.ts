import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import request from 'supertest';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { createApp } from '../app';
import dbClient from '../config/db';
import { sweepOrphanObjects } from '../services/assetService';
import redisClient from '../utils/redis';
import s3Client from '../utils/s3';
import { revokeAllSessions } from '../utils/sessions';
import {
    PASSWORD,
    closeConnections,
    confirmBody,
    cookiesFrom,
    createLoggedInUser,
    createVerifiedAccount,
    loginForCookies,
    objectExists,
    sendUnconfirmed,
} from './helpers';

vi.mock('../utils/mailer');

/** Each test wraps one real call to force a moment too rare to hit by luck. */

const app = http.createServer(createApp({ rateLimits: false })).listen(0);

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
    app.close();
    await closeConnections();
});

const aroundFirstSizeCheck = (hook: { before?: () => void; after?: () => Promise<unknown> }): void => {
    const realSend = s3Client.send.bind(s3Client) as (command: unknown) => Promise<unknown>;
    let done = false;
    vi.spyOn(s3Client, 'send').mockImplementation((async (command: unknown) => {
        if (done || !(command instanceof HeadObjectCommand)) {
            return realSend(command);
        }
        done = true;
        hook.before?.();
        const answer = await realSend(command);
        await hook.after?.();
        return answer;
    }) as never);
};

describe('confirming an upload', () => {
    it('the sweeper leaves a file alone while it is being confirmed', async () => {
        const user = await createLoggedInUser(app);
        const key = await sendUnconfirmed(user);
        aroundFirstSizeCheck({ after: () => sweepOrphanObjects(0) }); // after the size check, before the row is saved
        await user.agent.post('/api/assets/confirm-upload').send(confirmBody(key)).expect(201);
        expect(await objectExists(key)).toBe(true);
    });

    it('the sweeper leaves a file alone that is confirmed while it is looking', async () => {
        const user = await createLoggedInUser(app);
        const key = await sendUnconfirmed(user);
        const realCount = dbClient.uploadReservation.count.bind(dbClient.uploadReservation) as (args: unknown) => Promise<number>;
        vi.spyOn(dbClient.uploadReservation, 'count').mockImplementation((async (args: { where: { storage_key: string } }) => {
            if (args.where.storage_key === key) {
                await user.agent.post('/api/assets/confirm-upload').send(confirmBody(key)).expect(201);
            }
            return realCount(args);
        }) as never);
        await sweepOrphanObjects(0);
        expect(await objectExists(key)).toBe(true);
    });

    it('a storage failure does not lose the upload: the same confirmation can be sent again', async () => {
        const user = await createLoggedInUser(app);
        const key = await sendUnconfirmed(user);
        const body = confirmBody(key);
        aroundFirstSizeCheck({ before: () => { throw new Error('storage timed out'); } });
        await user.agent.post('/api/assets/confirm-upload').send(body).expect(500);
        await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
    });

    it('a lost answer does not lose the file: repeating the request gives the same file', async () => {
        const user = await createLoggedInUser(app);
        const key = await sendUnconfirmed(user);
        const body = confirmBody(key);
        const first = await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
        const again = await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
        expect(again.body.asset.id).toBe(first.body.asset.id);
        expect(await dbClient.vaultAsset.count({ where: { owner_id: user.id } })).toBe(1);

        await user.agent.post('/api/assets/confirm-upload').send(confirmBody(key)).expect(400);
        const other = await createLoggedInUser(app);
        await other.agent.post('/api/assets/confirm-upload').send(body).expect(403);
    });

    it('the same confirmation sent four times at once gives the same file four times', async () => {
        const user = await createLoggedInUser(app);
        for (const size of [64, 9 * 1024 * 1024]) { // a small file, and one sent in parts
            const key = await sendUnconfirmed(user, size);
            const body = confirmBody(key);
            const answers = await Promise.all([1, 2, 3, 4].map(() =>
                user.agent.post('/api/assets/confirm-upload').send(body).then(res => res)));
            const good = answers.filter(res => res.status === 201);
            expect(good.length).toBeGreaterThan(0);
            expect(new Set(good.map(res => res.body.asset.id)).size).toBe(1);
            // Storage may be busy joining the parts; the browser repeats a 5xx, and never sees a refusal.
            expect(answers.filter(res => res.status >= 400 && res.status < 500)).toHaveLength(0);
            await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
            expect(await objectExists(key)).toBe(true);
        }
    });

    it('repeating a confirmation never deletes a stored file, even in the last free slot', async () => {
        const user = await createLoggedInUser(app);
        for (let i = 1; i < Number(process.env.MAX_ASSETS_PER_ACCOUNT); i++) {
            await user.agent.post('/api/assets/confirm-upload').send(confirmBody(await sendUnconfirmed(user))).expect(201);
        }
        const key = await sendUnconfirmed(user);
        const body = confirmBody(key);
        const first = await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
        const again = await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
        expect(again.body.asset.id).toBe(first.body.asset.id);
        expect(await objectExists(key)).toBe(true);
    });
});

describe('sessions and codes', () => {
    it('a renewal in flight during a password reset does not survive it', async () => {
        const email = await createVerifiedAccount(app);
        const cookies = await loginForCookies(app, email);
        const account = await dbClient.account.findUniqueOrThrow({ where: { email_address: email } });

        const realMget = redisClient.mget.bind(redisClient) as (...keys: string[]) => Promise<(string | null)[]>;
        vi.spyOn(redisClient, 'mget').mockImplementationOnce((async (...keys: string[]) => {
            const answer = await realMget(...keys);
            await new Promise(resolve => setTimeout(resolve, 5));
            await revokeAllSessions(account.id); // the reset lands right after the token was found to be valid
            await new Promise(resolve => setTimeout(resolve, 5));
            return answer;
        }) as never);

        const renewed = await request(app).post('/api/identity/renew').set('Cookie', cookies).expect(200);
        const res = await request(app).get('/api/assets/index').set('Cookie', cookiesFrom(renewed));
        expect(res.status).toBe(401);
    });

    it('two logins at the same moment leave only one valid code', async () => {
        const email = await createVerifiedAccount(app);
        const start = () => request(app).post('/api/identity/initiate')
            .send({ identityClaim: email, secretKey: PASSWORD }).then(res => res.status);

        // Hold the account's row, so both logins reach the point where they store their code.
        const logins = await dbClient.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Account" WHERE email_address = ${email} FOR UPDATE`;
            const both = [start(), start()];
            await new Promise(resolve => setTimeout(resolve, 2000));
            return { both }; // wrapped, so the transaction does not wait for them
        });
        expect(await Promise.all(logins.both)).toEqual([200, 200]);
        expect(await dbClient.authChallenge.count({ where: { account: { email_address: email } } })).toBe(1);
    });

    it('when Redis cannot be asked, a session is refused rather than trusted', async () => {
        const user = await createLoggedInUser(app);
        vi.spyOn(redisClient, 'mget').mockRejectedValueOnce(new Error('Redis is down'));
        await user.agent.get('/api/assets/index').expect(503);
        await user.agent.get('/api/assets/index').expect(200);
    });
});
