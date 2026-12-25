import { afterAll, describe, expect, it, vi } from 'vitest';
import http from 'http';
import request from 'supertest';
import { createApp } from '../app';
import dbClient from '../config/db';
import { sha256Hex } from '../utils/tokenUtils';
import {
    PASSWORD,
    closeConnections,
    cookiesFrom,
    createLoggedInUser,
    createVerifiedAccount,
    lastResetToken,
    login,
    loginForCookies,
    renewalOf,
    startLogin,
    uniqueEmail,
} from './helpers';

vi.mock('../utils/mailer');

const app = http.createServer(createApp({ rateLimits: false })).listen(0);

const finalize = (cookie: string, code: string) =>
    request(app).post('/api/identity/finalize').set('Cookie', cookie).send({ challengeResponse: code });

afterAll(async () => {
    app.close();
    await closeConnections();
});

describe('input validation', () => {
    it('rejects missing fields', async () => {
        const res = await request(app).post('/api/identity/provision').send({ identityClaim: '', secretKey: '' });
        expect(res.status).toBe(400);
    });

    it('answers 400, not 500, when fields are not text', async () => {
        const provision = await request(app)
            .post('/api/identity/provision')
            .send({ identityClaim: { a: 1 }, secretKey: ['x'] });
        expect(provision.status).toBe(400);

        const initiate = await request(app).post('/api/identity/initiate').send({ identityClaim: 5, secretKey: null });
        expect(initiate.status).toBe(400);

        const finalize = await request(app).post('/api/identity/finalize').send({});
        expect(finalize.status).toBe(400);
    });

    it('answers 400 to malformed JSON', async () => {
        const res = await request(app)
            .post('/api/identity/initiate')
            .set('Content-Type', 'application/json')
            .send('{"identityClaim": ');
        expect(res.status).toBe(400);
        expect(res.body.fault).toBeDefined();
    });

    it('rejects an invalid email', async () => {
        const res = await request(app)
            .post('/api/identity/provision')
            .send({ identityClaim: 'not-an-email', secretKey: PASSWORD });
        expect(res.status).toBe(400);
    });
});

describe('one password rule everywhere', () => {
    const elevenChars = 'Abcdefgh123';
    const noUppercase = 'alllowercase123';

    it('sign-up refuses a password under 12 characters or without mixed characters', async () => {
        for (const weak of [elevenChars, noUppercase]) {
            const res = await request(app)
                .post('/api/identity/provision')
                .send({ identityClaim: uniqueEmail(), secretKey: weak });
            expect(res.status).toBe(400);
        }
    });

    it('password reset refuses exactly the same passwords', async () => {
        const email = await createVerifiedAccount(app);
        await request(app).post('/api/identity/forgot-password').send({ email }).expect(200);
        const token = lastResetToken(email);

        for (const weak of [elevenChars, noUppercase]) {
            const res = await request(app).post('/api/identity/reset-password').send({ token, newPassword: weak });
            expect(res.status).toBe(400);
        }
        await request(app)
            .post('/api/identity/reset-password')
            .send({ token, newPassword: 'BrandNewPass99' })
            .expect(200);
    });
});

describe('login', () => {
    it('refuses to log in before the email is verified', async () => {
        const email = uniqueEmail();
        await request(app).post('/api/identity/provision').send({ identityClaim: email, secretKey: PASSWORD }).expect(201);
        const res = await request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: PASSWORD });
        expect(res.status).toBe(403);
    });

    it('refuses a wrong password', async () => {
        const email = await createVerifiedAccount(app);
        const res = await request(app)
            .post('/api/identity/initiate')
            .send({ identityClaim: email, secretKey: 'WrongPassword12' });
        expect(res.status).toBe(401);
    });

    it('logs in with password plus emailed code, and sets HttpOnly cookies', async () => {
        const email = await createVerifiedAccount(app);
        const { code, cookie } = await startLogin(app, email);
        const res = await finalize(cookie, code);

        expect(res.status).toBe(200);
        const cookies = res.headers['set-cookie'] as unknown as string[];
        expect(cookies.some(c => c.startsWith('sid_primary=') && c.includes('HttpOnly') && c.includes('SameSite=Strict'))).toBe(true);
        expect(cookies.some(c => c.startsWith('sid_renewal=') && c.includes('HttpOnly'))).toBe(true);
    });

    it('a login code works only once', async () => {
        const email = await createVerifiedAccount(app);
        const { code, cookie } = await startLogin(app, email);
        await finalize(cookie, code).expect(200);
        const again = await finalize(cookie, code);
        expect(again.status).toBe(400);
    });

    it('starting a new login cancels the older code', async () => {
        const email = await createVerifiedAccount(app);
        const older = await startLogin(app, email);
        const newer = await startLogin(app, email);
        expect((await finalize(older.cookie, older.code)).status).toBe(400);
        await finalize(newer.cookie, newer.code).expect(200);
    });
});

describe('login codes cannot be brute-forced', () => {
    const wrongCodeFor = (right: string) => (right === '000000' ? '111111' : '000000');

    it('after 5 wrong guesses the code is dead, even for the right guess', async () => {
        const email = await createVerifiedAccount(app);
        const { code, cookie } = await startLogin(app, email);
        for (let i = 0; i < 5; i++) {
            expect((await finalize(cookie, wrongCodeFor(code))).status).toBe(401);
        }
        expect((await finalize(cookie, code)).status).toBe(429);
        expect((await finalize(cookie, code)).status).toBe(400);
    });

    it('30 guesses sent at the same time still get at most 5 checks', async () => {
        const email = await createVerifiedAccount(app);
        const { code, cookie } = await startLogin(app, email);
        const responses = await Promise.all(
            Array.from({ length: 30 }, () => finalize(cookie, wrongCodeFor(code)).then(res => res)));
        const checked = responses.filter(r => r.status === 401).length;
        expect(checked).toBeLessThanOrEqual(5);
        expect(checked).toBeGreaterThan(0);
    });

    it('starting over does not give more than 15 guesses a day for one account', async () => {
        const email = await createVerifiedAccount(app);
        for (let login = 0; login < 3; login++) {
            const { code, cookie } = await startLogin(app, email);
            const guesses = await Promise.all(
                Array.from({ length: 5 }, () => finalize(cookie, wrongCodeFor(code)).then(res => res.status)));
            expect(guesses).toEqual([401, 401, 401, 401, 401]);
        }
        const fourth = await startLogin(app, email);
        expect((await finalize(fourth.cookie, fourth.code)).status).toBe(429);

        await request(app).post('/api/identity/forgot-password').send({ email }).expect(200);
        await request(app).post('/api/identity/reset-password')
            .send({ token: lastResetToken(email), newPassword: 'BrandNewPass99' }).expect(200);
        await login(app, email, 'BrandNewPass99');
    });

    it('one account gets at most 10 codes an hour', async () => {
        const email = await createVerifiedAccount(app);
        for (let i = 0; i < 10; i++) {
            await startLogin(app, email);
        }
        const res = await request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: PASSWORD });
        expect(res.status).toBe(429);
    });
});

describe('a login code belongs to the browser that gave the password', () => {
    it('a stranger who knows the address can neither use up the guesses nor use the code', async () => {
        const email = await createVerifiedAccount(app);
        const { code, cookie } = await startLogin(app, email);

        const stranger = (sent: string) => request(app).post('/api/identity/finalize')
            .send({ referenceClaim: email, challengeResponse: sent }).then(res => res.status);
        for (let i = 0; i < 6; i++) {
            expect(await stranger('000000')).toBe(400);
        }
        expect(await stranger(code)).toBe(400);
        expect((await finalize('login_challenge=made-up', code)).status).toBe(400);

        await finalize(cookie, code).expect(200);
    });

    it('the cookie is out of reach of scripts and other sites, and only its hash is stored', async () => {
        const email = await createVerifiedAccount(app);
        const res = await request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: PASSWORD }).expect(200);
        expect(String(res.headers['set-cookie'])).toMatch(/login_challenge=[0-9a-f]{64};.*Path=\/api\/identity;.*HttpOnly; SameSite=Strict/);
        const token = cookiesFrom(res).replace('login_challenge=', '');
        const stored = await dbClient.authChallenge.findFirstOrThrow({ where: { account: { email_address: email } } });
        expect(stored.browser_hash).toBe(sha256Hex(token));
    });
});

describe('sessions are really revoked', () => {
    it('logout kills the 7-day renewal token as well as the session', async () => {
        const email = await createVerifiedAccount(app);
        const cookies = await loginForCookies(app, email);
        await request(app).get('/api/assets/index').set('Cookie', cookies).expect(200);

        await request(app).post('/api/identity/terminate').set('Cookie', cookies).expect(200);

        expect((await request(app).get('/api/assets/index').set('Cookie', cookies)).status).toBe(401);
        expect((await request(app).post('/api/identity/renew').set('Cookie', cookies)).status).toBe(401);
    });

    it('a password reset signs out every existing session and renewal token', async () => {
        const email = await createVerifiedAccount(app);
        const before = await loginForCookies(app, email);

        await request(app).post('/api/identity/forgot-password').send({ email }).expect(200);
        const token = lastResetToken(email);
        await request(app).post('/api/identity/reset-password').send({ token, newPassword: 'BrandNewPass99' }).expect(200);

        expect((await request(app).get('/api/assets/index').set('Cookie', before)).status).toBe(401);
        expect((await request(app).post('/api/identity/renew').set('Cookie', before)).status).toBe(401);

        const reuse = await request(app).post('/api/identity/reset-password').send({ token, newPassword: 'AnotherPass123' });
        expect(reuse.status).toBe(400);

        const oldPassword = await request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: PASSWORD });
        expect(oldPassword.status).toBe(401);
        await new Promise(resolve => setTimeout(resolve, 5));
        const after = await login(app, email, 'BrandNewPass99');
        await after.agent.get('/api/assets/index').expect(200);
    });

    it('deleting the account kills its tokens', async () => {
        const email = await createVerifiedAccount(app);
        const cookies = await loginForCookies(app, email);

        await request(app).delete('/api/identity/account').set('Cookie', cookies).send({ secretKey: PASSWORD }).expect(200);

        expect((await request(app).get('/api/assets/index').set('Cookie', cookies)).status).toBe(401);
        expect((await request(app).post('/api/identity/renew').set('Cookie', cookies)).status).toBe(401);
    });

    it('a valid renewal token gives a new session and a new renewal token', async () => {
        const email = await createVerifiedAccount(app);
        const first = renewalOf(await loginForCookies(app, email));

        const renewed = await request(app).post('/api/identity/renew').set('Cookie', first);
        expect(renewed.status).toBe(200);
        const fresh = cookiesFrom(renewed);
        expect(renewalOf(fresh)).not.toBe(first);
        await request(app).get('/api/assets/index').set('Cookie', fresh).expect(200);

        await request(app).post('/api/identity/renew').set('Cookie', renewalOf(fresh)).expect(200);
    });

    it('replaying a renewal token that was already used ends that login (stolen-token detection)', async () => {
        const email = await createVerifiedAccount(app);
        const stolen = renewalOf(await loginForCookies(app, email));

        const renewed = await request(app).post('/api/identity/renew').set('Cookie', stolen).expect(200);
        const usersToken = renewalOf(cookiesFrom(renewed));

        // After the grace period, a thief replays the old copy.
        await new Promise(resolve => setTimeout(resolve, 400));
        const replay = await request(app).post('/api/identity/renew').set('Cookie', stolen);
        expect(replay.status).toBe(401);

        const afterwards = await request(app).post('/api/identity/renew').set('Cookie', usersToken);
        expect(afterwards.status).toBe(401);
    });

    it('whichever token the browser kept after two renewals at once still works later', async () => {
        for (const kept of [0, 1]) {
            const token = renewalOf(await loginForCookies(app, await createVerifiedAccount(app)));
            const answers = [
                await request(app).post('/api/identity/renew').set('Cookie', token).expect(200),
                await request(app).post('/api/identity/renew').set('Cookie', token).expect(200),
            ];
            await new Promise(resolve => setTimeout(resolve, 400)); // the grace period is over
            await request(app).post('/api/identity/renew')
                .set('Cookie', renewalOf(cookiesFrom(answers[kept]))).expect(200);
        }
    });

    it('two renewals at the same moment both succeed (two browser tabs)', async () => {
        const email = await createVerifiedAccount(app);
        const token = renewalOf(await loginForCookies(app, email));
        const [a, b] = await Promise.all([
            request(app).post('/api/identity/renew').set('Cookie', token),
            request(app).post('/api/identity/renew').set('Cookie', token),
        ]);
        expect(a.status).toBe(200);
        expect(b.status).toBe(200);
    });

    it('one login ending does not end another login of the same account', async () => {
        const email = await createVerifiedAccount(app);
        const phone = await loginForCookies(app, email);
        const laptop = await loginForCookies(app, email);

        await request(app).post('/api/identity/terminate').set('Cookie', phone).expect(200);
        expect((await request(app).post('/api/identity/renew').set('Cookie', renewalOf(phone))).status).toBe(401);
        expect((await request(app).post('/api/identity/renew').set('Cookie', renewalOf(laptop))).status).toBe(200);
    });

    it('logout and stolen-token detection also stop the older 15-minute tokens', async () => {
        const list = (cookies: string) => request(app).get('/api/assets/index').set('Cookie', cookies).then(res => res.status);

        const first = await loginForCookies(app, await createVerifiedAccount(app));
        const second = cookiesFrom(await request(app).post('/api/identity/renew').set('Cookie', first).expect(200));
        expect([await list(first), await list(second)]).toEqual([200, 200]);
        await request(app).post('/api/identity/terminate').set('Cookie', second).expect(200);
        expect([await list(first), await list(second)]).toEqual([401, 401]);

        const stolen = await loginForCookies(app, await createVerifiedAccount(app));
        const users = cookiesFrom(await request(app).post('/api/identity/renew').set('Cookie', stolen).expect(200));
        await new Promise(resolve => setTimeout(resolve, 400)); // the grace period is over
        await request(app).post('/api/identity/renew').set('Cookie', stolen).expect(401);
        expect([await list(stolen), await list(users)]).toEqual([401, 401]);
    });

    it('a login ends 30 days after the password was given, however often it is renewed', async () => {
        const day = 24 * 60 * 60 * 1000;
        const recent = await createLoggedInUser(app, 'local', Date.now() - 29 * day);
        await recent.agent.post('/api/identity/renew').expect(200);
        const old = await createLoggedInUser(app, 'local', Date.now() - 30 * day);
        await old.agent.post('/api/identity/renew').expect(401);

        const renewed = cookiesFrom(await recent.agent.post('/api/identity/renew').expect(200));
        const claims = JSON.parse(Buffer.from(renewed.match(/sid_renewal=[^.]+\.([^.]+)/)![1], 'base64url').toString());
        expect(Date.now() - claims.ats).toBeGreaterThan(28 * day);
    });

    it('a deleted account cannot renew, even if revoking its sessions had failed', async () => {
        const user = await createLoggedInUser(app);
        await dbClient.account.delete({ where: { id: user.id } });
        await user.agent.post('/api/identity/renew').expect(401);
    });
});
