import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import jwtProvider from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../app';
import { assertRequiredEnv, isProduction } from '../config/env';
import Redis from 'ioredis';
import redisClient, { assertRedisReachable } from '../utils/redis';
import { closeConnections, createLoggedInUser } from './helpers';
import { startTokenFamily } from '../utils/sessions';

vi.mock('../utils/mailer');

const LIMIT = 4;
vi.stubEnv('AUTH_RATE_LIMIT', String(LIMIT));
const limited = http.createServer(createApp()).listen(0);
vi.unstubAllEnvs();
const app = http.createServer(createApp({ rateLimits: false })).listen(0);

afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
    limited.close();
    app.close();
    await closeConnections();
});

describe('rate limits', () => {
    // Only this file runs an app with limits, so clearing the counters disturbs no other test.
    beforeEach(async () => {
        const keys = await redisClient.keys('rl:*');
        if (keys.length > 0) {
            await redisClient.del(keys);
        }
    });

    const attempt = (path = '/api/identity/initiate', forwardedFor = '203.0.113.7') =>
        request(limited).post(path).set('X-Forwarded-For', forwardedFor).send({}).then(res => res.status);
    const useUpLimit = async () => {
        for (let i = 0; i < LIMIT; i++) {
            expect(await attempt()).toBe(400);
        }
    };

    it('stop login attempts after the configured number, for every login route together', async () => {
        await useUpLimit();
        expect(await attempt()).toBe(429);
        for (const route of ['finalize', 'provision', 'verify-email', 'forgot-password', 'reset-password']) {
            expect(await attempt(`/api/identity/${route}`), route).toBe(429);
        }
        expect((await request(limited).get('/api/identity/google').set('X-Forwarded-For', '203.0.113.7')).status).toBe(429);
        expect(await attempt('/api/identity/initiate', '203.0.113.8')).toBe(400);
        expect((await request(limited).get('/api/assets/index').set('X-Forwarded-For', '203.0.113.7')).status).toBe(401);
    });

    it('cannot be dodged by writing the path differently', async () => {
        await useUpLimit();
        for (const path of [
            '/api/identity/%69nitiate', '/%61pi/identity/initiate', '/api/identity/INITIATE',
            '/api/identity/initiate/', '/api//identity/initiate', '/api/identity/./initiate',
        ]) {
            // Either still limited, or not a route at all. Never a password check (400 or 401).
            expect([404, 429], path).toContain(await attempt(path));
        }
    });

    it('cannot be dodged with a made-up X-Forwarded-For entry', async () => {
        await useUpLimit();
        // The proxy appends the real address last; what the client wrote before it is ignored.
        expect(await attempt('/api/identity/initiate', '198.51.100.1, 203.0.113.7')).toBe(429);
    });

    it('limit downloads, and leave health checks alone', async () => {
        const ticket = '/api/assets/ticket/download/00000000-0000-4000-8000-000000000000';
        const statuses = await Promise.all(Array.from({ length: 65 }, () => attempt(ticket)));
        expect(statuses.filter(status => status === 404)).toHaveLength(60);
        expect(statuses.filter(status => status === 429)).toHaveLength(5);
        const health = await request(limited).get('/api/health').expect(200);
        expect(health.headers['ratelimit-limit']).toBeUndefined();
    });
});

describe('responses', () => {
    it('carry the security headers', async () => {
        const { headers } = await request(app).get('/api/health').expect(200);
        expect(headers['content-security-policy']).toContain("default-src 'none'");
        expect(headers['x-content-type-options']).toBe('nosniff');
        expect(headers['x-frame-options']).toBe('DENY');
        expect(headers['strict-transport-security']).toContain('max-age=');
        expect(headers['x-powered-by']).toBeUndefined();
    });

    it('answer bad requests with a short JSON fault, never a stack trace', async () => {
        const tooBig = await request(app).post('/api/identity/initiate').send({ identityClaim: 'a'.repeat(110_000) });
        expect(tooBig.status).toBe(413);
        const badPath = await request(app).delete('/api/assets/%ff');
        expect(badPath.status).toBe(400);
        const unknown = await request(app).get('/api/nothing-here');
        expect(unknown.status).toBe(404);
        for (const res of [tooBig, badPath, unknown]) {
            expect(Object.keys(res.body)).toEqual(['fault']);
        }
    });

    it('allow only the frontend to make credentialed requests in production', async () => {
        vi.stubEnv('FRONTEND_URL', 'https://vault.example.com/');
        const allowedFor = async (origin: string): Promise<boolean> => {
            const res = await request(createApp({ rateLimits: false })).get('/api/health').set('Origin', origin);
            return res.headers['access-control-allow-origin'] === origin;
        };
        expect(await allowedFor('http://localhost:5173')).toBe(true);

        vi.stubEnv('RUNTIME_ENV', 'production');
        expect(await allowedFor('https://vault.example.com')).toBe(true);
        expect(await allowedFor('http://localhost:5173')).toBe(false);
        expect(await allowedFor('https://evil.example')).toBe(false);
    });
});

describe('session cookies', () => {
    it('are refused when forged, expired, unsigned or of the wrong kind', async () => {
        const user = await createLoggedInUser(app);
        await startTokenFamily('forgery-test', 'x');
        const claims = { sub: user.id, jti: 'x', ims: Date.now(), ats: Date.now(), fid: 'forgery-test' };
        const key = process.env.SIGNING_KEY_PRIMARY as string;
        const tokens = {
            good: jwtProvider.sign(claims, key, { expiresIn: 60 }),
            anotherKey: jwtProvider.sign(claims, 'somebody-elses-key', { expiresIn: 60 }),
            expired: jwtProvider.sign(claims, key, { expiresIn: -1 }),
            unsigned: jwtProvider.sign(claims, '', { algorithm: 'none', expiresIn: 60 }),
            renewal: jwtProvider.sign(claims, process.env.SIGNING_KEY_RENEWAL as string, { expiresIn: 60 }),
        };
        const statuses: Record<string, number> = {};
        for (const [name, token] of Object.entries(tokens)) {
            statuses[name] = (await request(app).get('/api/assets/index').set('Cookie', `sid_primary=${token}`)).status;
        }
        expect(statuses).toEqual({ good: 200, anotherKey: 401, expired: 401, unsigned: 401, renewal: 401 });
    });

    it('are marked Secure in production', async () => {
        vi.stubEnv('RUNTIME_ENV', 'production');
        const user = await createLoggedInUser(app);
        const res = await user.agent.post('/api/identity/renew').expect(200);
        for (const cookie of res.headers['set-cookie'] as unknown as string[]) {
            expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
        }
    });
});

describe('startup checks', () => {
    const production = (changes: Record<string, string> = {}) => {
        const settings = {
            RUNTIME_ENV: 'production', ALLOW_MOCK_EMAIL: '',
            FRONTEND_URL: 'https://vault.example.com', BACKEND_URL: 'https://vault.example.com',
            S3_ENDPOINT: 'https://storage.example.com', S3_ACCESS_KEY: 'vault', S3_SECRET_KEY: 'a-key-of-its-own', S3_BUCKET_NAME: 'vault',
            EMAIL_HOST: 'smtp.example.com', EMAIL_USER: 'vault', EMAIL_PASS: 'secret',
            ...changes,
        };
        for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
    };

    it('accept the development settings, and complete production settings', () => {
        expect(assertRequiredEnv).not.toThrow();
        production();
        expect(assertRequiredEnv).not.toThrow();
    });

    it('refuse missing, short or shared signing keys', () => {
        vi.stubEnv('SIGNING_KEY_PRIMARY', '');
        expect(assertRequiredEnv).toThrow(/SIGNING_KEY_PRIMARY/);
        vi.stubEnv('SIGNING_KEY_PRIMARY', 'too-short');
        expect(assertRequiredEnv).toThrow(/at least 32/);
        vi.stubEnv('SIGNING_KEY_PRIMARY', process.env.SIGNING_KEY_RENEWAL as string);
        expect(assertRequiredEnv).toThrow(/different/);
    });

    it('refuse production without email, where login codes would only reach the log', () => {
        production({ EMAIL_HOST: '' });
        expect(assertRequiredEnv).toThrow(/EMAIL_HOST/);
        vi.stubEnv('ALLOW_MOCK_EMAIL', 'true');
        expect(assertRequiredEnv).not.toThrow();
    });

    it('treat a forgotten mode as production, and refuse a misspelt one', () => {
        for (const mode of ['', 'prod', 'Production', 'dev']) {
            vi.stubEnv('RUNTIME_ENV', mode);
            expect(isProduction(), mode).toBe(true);
        }
        expect(assertRequiredEnv).toThrow(/RUNTIME_ENV/);
        production({ RUNTIME_ENV: '', EMAIL_HOST: '' });
        expect(assertRequiredEnv).toThrow(/EMAIL_HOST/);
    });

    it('refuse production with a setting missing or the default storage key', () => {
        for (const name of ['FRONTEND_URL', 'BACKEND_URL', 'S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_BUCKET_NAME']) {
            production({ [name]: '' });
            expect(assertRequiredEnv, name).toThrow(name);
        }
        production({ S3_SECRET_KEY: 'minioadmin' });
        expect(assertRequiredEnv).toThrow(/default/);
    });

    it('refuse a Redis that cannot be reached or turns the backend away, and say which', async () => {
        await expect(assertRedisReachable()).resolves.toBeUndefined();

        const quick = { maxRetriesPerRequest: 1, retryStrategy: () => 1 };
        const nowhere = new Redis('redis://localhost:1', quick).on('error', () => undefined);
        await expect(assertRedisReachable(nowhere, 2)).rejects.toThrow(/ECONNREFUSED.*REDIS_URL/);
        nowhere.disconnect();

        await redisClient.call('ACL', 'SETUSER', 'no-ping', 'on', 'nopass', '~*', '+@all', '-ping');
        const { host, port } = redisClient.options;
        const turnedAway = new Redis({ ...quick, host, port, username: 'no-ping', password: 'any' }).on('error', () => undefined);
        try {
            await expect(assertRedisReachable(turnedAway, 2)).rejects.toThrow(/NOPERM/);
        } finally {
            turnedAway.disconnect();
            await redisClient.call('ACL', 'DELUSER', 'no-ping');
        }
    });
});

describe('a backend behind a proxy that knows the secret', () => {
    it('answers nobody else, except for health checks', async () => {
        vi.stubEnv('PROXY_SECRET', 'only-the-proxy-knows');
        const guarded = createApp({ rateLimits: false });
        await request(guarded).get('/api/health').expect(200);
        await request(guarded).get('/api/identity/options').expect(403);
        await request(guarded).get('/api/identity/options').set('X-Proxy-Secret', 'a guess').expect(403);
        await request(guarded).get('/api/identity/options').set('X-Proxy-Secret', 'only-the-proxy-knows').expect(200);
    });
});
