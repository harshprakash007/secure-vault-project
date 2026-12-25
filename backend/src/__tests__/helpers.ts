import { vi } from 'vitest';
import crypto from 'crypto';
import request from 'supertest';
import { Server } from 'http';
import { HeadObjectCommand } from '@aws-sdk/client-s3';
import dbClient from '../config/db';
import redisClient from '../utils/redis';
import s3Client from '../utils/s3';
import { BUCKET_NAME } from '../config/env';
import { startTokenFamily } from '../utils/sessions';
import { mintRenewalToken, mintSessionToken } from '../utils/tokenUtils';
import * as mailer from '../utils/mailer';

export const PASSWORD = 'CorrectHorse12';

export const closeConnections = async (): Promise<void> => {
    await dbClient.$disconnect();
    redisClient.disconnect();
};

export const uniqueEmail = (): string => `user-${crypto.randomUUID()}@securevault.test`;

const lastMailed = (mock: (email: string, secret: string) => Promise<void>, email: string): string => {
    const calls = vi.mocked(mock).mock.calls.filter(call => call[0] === email);
    if (calls.length === 0) {
        throw new Error(`No mail was sent to ${email}`);
    }
    return calls[calls.length - 1][1];
};

export const lastVerificationToken = (email: string): string => lastMailed(mailer.sendVerificationEmail, email);
export const lastLoginCode = (email: string): string => lastMailed(mailer.sendMfaOtpEmail, email);
export const lastResetToken = (email: string): string => lastMailed(mailer.sendPasswordResetEmail, email);

export interface TestUser {
    id: string;
    email: string;
    agent: ReturnType<typeof request.agent>;
}

export const createVerifiedAccount = async (app: Server): Promise<string> => {
    const email = uniqueEmail();
    const provision = await request(app)
        .post('/api/identity/provision')
        .send({ identityClaim: email, secretKey: PASSWORD });
    if (provision.status !== 201) {
        throw new Error(`Sign-up failed: ${provision.status} ${JSON.stringify(provision.body)}`);
    }
    await request(app).post('/api/identity/verify-email').send({ token: lastVerificationToken(email) }).expect(200);
    return email;
};

export const login = async (app: Server, email: string, password = PASSWORD): Promise<TestUser> => {
    const agent = request.agent(app);
    await agent.post('/api/identity/initiate').send({ identityClaim: email, secretKey: password }).expect(200);
    const finalized = await agent
        .post('/api/identity/finalize')
        .send({ challengeResponse: lastLoginCode(email) })
        .expect(200);
    return { id: finalized.body.identity.identifier, email, agent };
};

export const cookiesFrom = (res: request.Response): string =>
    (res.headers['set-cookie'] as unknown as string[]).map(cookie => cookie.split(';')[0]).join('; ');

export const renewalOf = (cookies: string): string =>
    cookies.split('; ').filter(cookie => cookie.startsWith('sid_renewal=')).join('; ');

export const startLogin = async (app: Server, email: string, password = PASSWORD): Promise<{ code: string; cookie: string }> => {
    const res = await request(app).post('/api/identity/initiate').send({ identityClaim: email, secretKey: password }).expect(200);
    return { code: lastLoginCode(email), cookie: cookiesFrom(res) };
};

export const loginForCookies = async (app: Server, email: string): Promise<string> => {
    const { cookie } = await startLogin(app, email);
    return cookiesFrom(await request(app)
        .post('/api/identity/finalize')
        .set('Cookie', cookie)
        .send({ challengeResponse: lastLoginCode(email) })
        .expect(200));
};

/** Made directly, because the real login hashes several secrets. */
export const createLoggedInUser = async (app: Server, provider = 'local', signedInAt = Date.now()): Promise<TestUser> => {
    const { id, email_address: email } = await dbClient.account.create({
        data: { email_address: uniqueEmail(), credential_hash: 'not used in this test', is_verified: true, auth_provider: provider },
    });
    const session = { accountId: id, familyId: crypto.randomUUID(), signedInAt };
    const jti = crypto.randomUUID();
    await startTokenFamily(session.familyId, jti);
    const agent = request.agent(app);
    agent.jar.setCookies([
        `sid_primary=${mintSessionToken(session, Date.now())}`,
        `sid_renewal=${mintRenewalToken(session, jti, Date.now())}`,
    ]);
    return { id, email, agent };
};

export const randomVerifier = (): string => crypto.randomBytes(32).toString('hex');

export interface UploadedFile {
    id: string;
    storageKey: string;
    verifier: string;
    content: Buffer;
    encryptedName: string;
}

export const randomEncryptedName = (): string => crypto.randomBytes(40).toString('hex');

export const confirmBody = (storageKey: string, verifier = randomVerifier(), encryptedName = randomEncryptedName()) => ({
    storage_key: storageKey,
    access_verifier: verifier,
    iv: crypto.randomBytes(12).toString('hex'),
    salt: crypto.randomBytes(16).toString('hex'),
    encrypted_filename: encryptedName,
    filename_iv: crypto.randomBytes(12).toString('hex'),
});

const put = async (url: string, body: Buffer, contentType?: string): Promise<Response> =>
    fetch(url, { method: 'PUT', body: new Uint8Array(body), headers: contentType ? { 'Content-Type': contentType } : {} });

/** Returns the storage key. */
export const sendUnconfirmed = async (user: TestUser, content: Buffer | number = 64): Promise<string> => {
    const body = typeof content === 'number' ? crypto.randomBytes(content) : content;
    const presigned = await user.agent.get('/api/assets/presigned-url').query({ size_bytes: body.length }).expect(200);
    const { storageKey, partSize, partCount } = presigned.body;
    const check = async (sent: Response): Promise<void> => {
        if (!sent.ok) {
            throw new Error(`Storage refused the upload: ${sent.status} ${await sent.text()}`);
        }
    };

    if (presigned.body.mode === 'single') {
        await check(await put(presigned.body.uploadUrl, body, 'application/octet-stream'));
        return storageKey;
    }
    const numbers = Array.from({ length: partCount }, (_, i) => i + 1);
    const links = await user.agent.post('/api/assets/upload-parts')
        .send({ storage_key: storageKey, part_numbers: numbers }).expect(200);
    for (const n of numbers) {
        await check(await put(links.body.urls[n], body.subarray((n - 1) * partSize, n * partSize)));
    }
    return storageKey;
};

export const uploadFile = async (user: TestUser, content = crypto.randomBytes(2048)): Promise<UploadedFile> => {
    const storageKey = await sendUnconfirmed(user, content);
    const body = confirmBody(storageKey);
    const confirmed = await user.agent.post('/api/assets/confirm-upload').send(body).expect(201);
    return {
        id: confirmed.body.asset.id,
        storageKey,
        verifier: body.access_verifier,
        content,
        encryptedName: body.encrypted_filename,
    };
};

export const objectExists = async (storageKey: string): Promise<boolean> => {
    try {
        await s3Client.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: storageKey }));
        return true;
    } catch {
        return false;
    }
};

export const expireReservation = async (storageKey: string): Promise<void> => {
    await dbClient.uploadReservation.update({
        where: { storage_key: storageKey },
        data: { expires_at: new Date(Date.now() - 60 * 60 * 1000) },
    });
};
