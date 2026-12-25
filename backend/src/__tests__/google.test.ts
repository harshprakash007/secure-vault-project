import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import request from 'supertest';
import { createApp } from '../app';
import dbClient from '../config/db';
import passport, { googleStrategy } from '../config/passport';
import { NO_PASSWORD } from '../services/googleAccount';
import * as mailer from '../utils/mailer';
import { PASSWORD, closeConnections, cookiesFrom, createVerifiedAccount, loginForCookies, startLogin, uniqueEmail } from './helpers';

vi.mock('../utils/mailer');

const app = http.createServer(createApp({ rateLimits: false })).listen(0);

interface Profile { sub: string; email: string; email_verified?: boolean }

/** Plays Google: swaps a code for the profile if the PKCE verifier matches. */
const pending = new Map<string, { profile: Profile; challenge: string }>();
const google = http.createServer((req, res) => {
    const answer = (status: number, body: object) =>
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    let text = '';
    req.on('data', chunk => { text += chunk; }).on('end', () => {
        if (req.url === '/token') {
            const form = new URLSearchParams(text);
            const sent = crypto.createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
            const code = form.get('code') ?? '';
            return pending.get(code)?.challenge === sent
                ? answer(200, { access_token: code, token_type: 'Bearer' })
                : answer(400, { error: 'invalid_grant' });
        }
        const token = new URL(req.url ?? '', 'http://google').searchParams.get('access_token')
            ?? req.headers.authorization?.replace('Bearer ', '') ?? '';
        return answer(200, pending.get(token)?.profile ?? {});
    });
});

beforeAll(async () => {
    vi.mocked(mailer.sendGoogleLinkedEmail).mockResolvedValue(undefined);
    await new Promise<void>(resolve => { google.listen(0, '127.0.0.1', resolve); });
    const base = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
    passport.use(googleStrategy({
        authorizationURL: `${base}/auth`, tokenURL: `${base}/token`, userProfileURL: `${base}/userinfo`,
    }));
});

afterAll(async () => {
    app.close();
    google.close();
    await closeConnections();
});

const leaveForGoogle = async (profile: Profile) => {
    const res = await request(app).get('/api/identity/google').expect(302);
    const params = new URL(res.headers.location).searchParams;
    const code = crypto.randomUUID();
    pending.set(code, { profile, challenge: params.get('code_challenge') ?? '' });
    return { code, state: params.get('state') ?? '', cookie: cookiesFrom(res), params, setCookie: res.headers['set-cookie'] };
};

const comeBack = (code: string, state: string, cookie = '') =>
    request(app).get('/api/identity/google/callback').query({ code, state }).set('Cookie', cookie);

const signIn = async (profile: Profile) => {
    const trip = await leaveForGoogle(profile);
    return comeBack(trip.code, trip.state, trip.cookie);
};

const person = (email = uniqueEmail()): Profile => ({ sub: crypto.randomUUID(), email, email_verified: true });
const FAILED = 'http://localhost:5173/auth/identify?error=oauth_failed';
const WORKSPACE = 'http://localhost:5173/workspace';

const signedInAs = async (res: request.Response): Promise<string> => {
    expect(res.headers.location).toBe(WORKSPACE);
    const token = cookiesFrom(res).match(/sid_primary=[^.]+\.([^.]+)/)![1];
    return JSON.parse(Buffer.from(token, 'base64url').toString()).sub;
};

describe('Google sign-in belongs to the browser that started it', () => {
    it('sends a random state and a PKCE challenge, and remembers them in a signed cookie', async () => {
        const first = await leaveForGoogle(person());
        const second = await leaveForGoogle(person());
        expect(first.state).toMatch(/^[0-9a-f]{64}$/);
        expect(first.state).not.toBe(second.state);
        expect(first.params.get('code_challenge_method')).toBe('S256');
        expect(String(first.setCookie)).toMatch(/HttpOnly; SameSite=Lax/);
    });

    it('refuses a callback link opened in another browser (sign-in forgery)', async () => {
        const attacker = await leaveForGoogle(person());
        const victim = await leaveForGoogle(person());
        for (const cookie of ['', victim.cookie, `${attacker.cookie}x`]) {
            const res = await comeBack(attacker.code, attacker.state, cookie);
            expect(res.headers.location).toBe(FAILED);
            expect(String(res.headers['set-cookie'])).not.toContain('sid_primary');
        }
    });

    it('sends every failure to the login page', async () => {
        const denied = await request(app).get('/api/identity/google/callback').query({ error: 'access_denied' });
        expect(denied.headers.location).toBe(FAILED);
        const trip = await leaveForGoogle(person());
        const badCode = await comeBack('no-such-code', trip.state, trip.cookie);
        expect(badCode.headers.location).toBe(FAILED);

        vi.stubEnv('GOOGLE_CLIENT_ID', '');
        const off = await request(app).get('/api/identity/google');
        vi.unstubAllEnvs();
        expect(off.headers.location).toBe('http://localhost:5173/auth/identify?error=oauth_not_configured');
    });
});

describe('which account a Google user gets', () => {
    it('a new user gets a verified account without a password, and the same one next time', async () => {
        const someone = person();
        const id = await signedInAs(await signIn(someone));
        expect(await signedInAs(await signIn(someone))).toBe(id);
        const account = await dbClient.account.findUniqueOrThrow({ where: { id } });
        expect(account).toMatchObject({ is_verified: true, credential_hash: NO_PASSWORD, provider_id: someone.sub });
    });

    it('refuses an address Google has not verified', async () => {
        for (const email_verified of [false, undefined]) {
            const res = await signIn({ ...person(), email_verified });
            expect(res.headers.location).toBe(FAILED);
        }
    });

    it('keeps the account when the person changes their address', async () => {
        const someone = person();
        const id = await signedInAs(await signIn(someone));
        expect(await signedInAs(await signIn({ ...someone, email: uniqueEmail() }))).toBe(id);
    });

    it('does not give an account to another Google user who later got the same address', async () => {
        const first = person();
        await signIn(first);
        expect((await signIn(person(first.email))).headers.location).toBe(FAILED);
    });

    it('opens the existing account for the same address in any letter case, and drops its old password', async () => {
        const email = await createVerifiedAccount(app);
        const before = await dbClient.account.findUniqueOrThrow({ where: { email_address: email } });
        expect(await signedInAs(await signIn(person(email.toUpperCase())))).toBe(before.id);
        const password = await request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: PASSWORD });
        expect(password.status).toBe(401);
    });

    it('linking ends every older session and login code, and tells the owner', async () => {
        const email = await createVerifiedAccount(app);
        const before = await loginForCookies(app, email);
        const { code, cookie } = await startLogin(app, email);

        const linked = cookiesFrom(await signIn(person(email)));
        expect((await request(app).get('/api/assets/index').set('Cookie', before)).status).toBe(401);
        expect((await request(app).post('/api/identity/renew').set('Cookie', before)).status).toBe(401);
        expect((await request(app).post('/api/identity/finalize').set('Cookie', cookie).send({ challengeResponse: code })).status).toBe(400);
        await request(app).get('/api/assets/index').set('Cookie', linked).expect(200);
        expect(vi.mocked(mailer.sendGoogleLinkedEmail)).toHaveBeenCalledWith(email);
    });
});
