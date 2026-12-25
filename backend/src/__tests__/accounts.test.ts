import { afterAll, describe, expect, it, vi } from 'vitest';
import argon2 from 'argon2';
import http from 'http';
import request from 'supertest';
import { createApp } from '../app';
import dbClient from '../config/db';
import { MAX_CONCURRENT_HASHES } from '../config/env';
import * as mailer from '../utils/mailer';
import { hashSecret } from '../utils/passwords';
import redisClient from '../utils/redis';
import { sha256Hex } from '../utils/tokenUtils';
import {
    PASSWORD,
    closeConnections,
    cookiesFrom,
    createLoggedInUser,
    createVerifiedAccount,
    lastLoginCode,
    lastResetToken,
    lastVerificationToken,
    login,
    uniqueEmail,
} from './helpers';

vi.mock('../utils/mailer');

const app = http.createServer(createApp({ rateLimits: false })).listen(0);

afterAll(async () => {
    app.close();
    await closeConnections();
});

const signUp = (email: string) =>
    request(app).post('/api/identity/provision').send({ identityClaim: email, secretKey: PASSWORD });
const startLogin = (email: string, password = PASSWORD) =>
    request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: password });
const verify = (token: string) => request(app).post('/api/identity/verify-email').send({ token });
const forgot = (email: string) => request(app).post('/api/identity/forgot-password').send({ email });
const reset = (token: string, newPassword = 'BrandNewPass99') =>
    request(app).post('/api/identity/reset-password').send({ token, newPassword });
const aMomentAgo = () => new Date(Date.now() - 1000);

describe('one account per address, whatever the letter case', () => {
    it('refuses a second sign-up that differs only in case', async () => {
        const email = uniqueEmail();
        await signUp(email.toUpperCase()).expect(201);
        await signUp(email).expect(409);
        expect(await dbClient.account.count({ where: { email_address: email } })).toBe(1);
    });

    it('two sign-ups for one address at the same moment make one account', async () => {
        const email = uniqueEmail();
        const statuses = (await Promise.all([signUp(email), signUp(email)])).map(r => r.status).sort();
        expect(statuses).toEqual([201, 409]);
    });

    it('login and password reset ignore the case', async () => {
        const email = await createVerifiedAccount(app);
        await startLogin(email.toUpperCase()).expect(200);
        await request(app).post('/api/identity/forgot-password').send({ email: ` ${email.toUpperCase()} ` }).expect(200);
        expect(lastResetToken(email)).toMatch(/^[0-9a-f]{64}$/);
    });
});

describe('links sent by email', () => {
    it('are stored only as their SHA-256', async () => {
        const email = uniqueEmail();
        await signUp(email).expect(201);
        const token = lastVerificationToken(email);
        const row = await dbClient.account.findUnique({ where: { email_address: email } });
        expect(row!.verification_token).toBe(sha256Hex(token));
        await verify(row!.verification_token!).expect(400);
        await verify(token).expect(200);

        await request(app).post('/api/identity/forgot-password').send({ email }).expect(200);
        const reset = lastResetToken(email);
        expect(await redisClient.exists(`reset:${reset}`)).toBe(0);
        expect(await redisClient.get(`reset:${sha256Hex(reset)}`)).toBe(row!.id);
    });

    it('someone whose verification link expired gets in through a password reset', async () => {
        const email = uniqueEmail();
        await signUp(email).expect(201);
        await dbClient.account.update({ where: { email_address: email }, data: { token_expires_at: aMomentAgo() } });
        await verify(lastVerificationToken(email)).expect(403);

        await request(app).post('/api/identity/forgot-password').send({ email }).expect(200);
        await request(app).post('/api/identity/reset-password')
            .send({ token: lastResetToken(email), newPassword: 'BrandNewPass99' }).expect(200);
        await login(app, email, 'BrandNewPass99');
    });

    it('a sign-up whose email could not be sent can be tried again', async () => {
        const email = uniqueEmail();
        vi.mocked(mailer.sendVerificationEmail).mockRejectedValueOnce(new Error('SMTP is down'));
        await signUp(email).expect(502);
        await signUp(email).expect(201);
    });
});

describe('login', () => {
    it('refuses a login code older than 5 minutes', async () => {
        const email = await createVerifiedAccount(app);
        const cookie = cookiesFrom(await startLogin(email).expect(200));
        await dbClient.authChallenge.updateMany({
            where: { account: { email_address: email } },
            data: { expires_at: aMomentAgo() },
        });
        const res = await request(app).post('/api/identity/finalize').set('Cookie', cookie)
            .send({ challengeResponse: lastLoginCode(email) });
        expect(res.status).toBe(403);
    });

    it('tells a stranger nothing: a wrong password looks the same for every kind of address', async () => {
        const unverified = uniqueEmail();
        await signUp(unverified).expect(201);
        const google = (await createLoggedInUser(app, 'google')).email;
        const argon = vi.spyOn(argon2, 'verify');
        const answers = await Promise.all([await createVerifiedAccount(app), unverified, uniqueEmail(), google]
            .map(email => startLogin(email, 'WrongPassword12')));
        expect(answers.map(r => r.status)).toEqual([401, 401, 401, 401]);
        expect(new Set(answers.map(r => r.body.fault)).size).toBe(1);
        // The same work each time, so the response time tells nothing either.
        expect(argon).toHaveBeenCalledTimes(4);
        argon.mockRestore();
    });
});

describe('forgotten passwords', () => {
    it('give the same answer for every address, even when the email cannot be sent', async () => {
        const known = await createVerifiedAccount(app);
        const google = (await createLoggedInUser(app, 'google')).email;
        const answers = [await forgot(known), await forgot(uniqueEmail()), await forgot(google)];
        vi.mocked(mailer.sendPasswordResetEmail).mockRejectedValueOnce(new Error('SMTP is down'));
        answers.push(await forgot(known));
        expect(answers.map(r => r.status)).toEqual([200, 200, 200, 200]);
        expect(new Set(answers.map(r => JSON.stringify(r.body))).size).toBe(1);
        expect(vi.mocked(mailer.sendUsesGoogleEmail)).toHaveBeenCalledWith(google);
    });

    it('using one reset link cancels the others and any login code', async () => {
        const email = await createVerifiedAccount(app);
        const cookie = cookiesFrom(await startLogin(email).expect(200));
        await forgot(email).expect(200);
        const older = lastResetToken(email);
        await forgot(email).expect(200);
        await reset(lastResetToken(email)).expect(200);
        await reset(older, 'AnotherPass123').expect(400);
        const finalized = await request(app).post('/api/identity/finalize').set('Cookie', cookie)
            .send({ challengeResponse: lastLoginCode(email) });
        expect(finalized.status).toBe(400);
        await startLogin(email, 'BrandNewPass99').expect(200);
    });

    it('cannot be used to flood a mailbox: 5 emails an hour, with the same answer after that', async () => {
        const email = await createVerifiedAccount(app);
        for (let i = 0; i < 12; i++) {
            await forgot(email).expect(200);
        }
        const sent = vi.mocked(mailer.sendPasswordResetEmail).mock.calls.filter(call => call[0] === email);
        expect(sent).toHaveLength(5);
    });
});

describe('addresses', () => {
    it('that name another mailbox, or that the database cannot store, are refused', async () => {
        const target = uniqueEmail();
        for (const email of [`zz<${target}>`, `zz,${target}`, `"a b"@x.test`, `a;${target}`, `a\u0000${target}`]) {
            await signUp(email).expect(400);
        }
        await startLogin('a\u0000b@x.test').expect(400);
        await forgot('a\u0000b@x.test').expect(400);
        await signUp(`first.last+tag@sub.${target.split('@')[1]}`.replace('first', `u${Date.now()}`)).expect(201);
    });
});

describe('deleting an account', () => {
    it('takes the password, not only an open session', async () => {
        const user = await login(app, await createVerifiedAccount(app));
        const described = await user.agent.get('/api/identity/account').expect(200);
        expect(described.body).toEqual({ email: user.email, has_password: true });

        await user.agent.delete('/api/identity/account').expect(403);
        for (let i = 0; i < 4; i++) {
            await user.agent.delete('/api/identity/account').send({ secretKey: 'WrongPassword12' }).expect(403);
        }
        await user.agent.delete('/api/identity/account').send({ secretKey: 'WrongPassword12' }).expect(429);
        expect(await dbClient.account.count({ where: { id: user.id } })).toBe(1);

        const other = await login(app, await createVerifiedAccount(app));
        await other.agent.delete('/api/identity/account').send({ secretKey: PASSWORD }).expect(200);
        expect(await dbClient.account.count({ where: { id: other.id } })).toBe(0);
    });

    it('takes a fresh sign-in for someone who uses Google', async () => {
        const stale = await createLoggedInUser(app, 'google', Date.now() - 11 * 60 * 1000);
        await stale.agent.delete('/api/identity/account').expect(403);
        const fresh = await createLoggedInUser(app, 'google');
        expect((await fresh.agent.get('/api/identity/account')).body.has_password).toBe(false);
        await fresh.agent.delete('/api/identity/account').expect(200);
    });
});

describe('password hashing', () => {
    it('never runs more hashes at once than configured, and refuses when too many wait', async () => {
        let running = 0;
        let most = 0;
        const argon = vi.spyOn(argon2, 'hash').mockImplementation((async () => {
            most = Math.max(most, ++running);
            await new Promise(resolve => setTimeout(resolve, 2));
            running--;
            return 'hash';
        }) as never);
        const results = await Promise.allSettled(Array.from({ length: 150 }, () => hashSecret('x')));
        argon.mockRestore();
        expect(most).toBe(MAX_CONCURRENT_HASHES);
        expect(results.filter(result => result.status === 'rejected')).toHaveLength(150 - 100 - MAX_CONCURRENT_HASHES);
    });
});
