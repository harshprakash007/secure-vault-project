import jwtProvider from 'jsonwebtoken';
import cryptoModule from 'crypto';
import { MAX_LOGIN_AGE_MS, RENEWAL_TTL_SECONDS, SESSION_TTL_SECONDS } from '../config/env';

export interface TokenClaims {
    sub: string;
    jti: string;
    /** In milliseconds, so every token issued before a password reset can be rejected. */
    ims: number;
    /** The login this token belongs to. */
    fid: string;
    /** When the user signed in, in milliseconds. Renewals do not change it. */
    ats: number;
    /** In seconds. */
    exp: number;
}

export interface Login {
    accountId: string;
    familyId: string;
    signedInAt: number;
}

const signingKey = (name: 'SIGNING_KEY_PRIMARY' | 'SIGNING_KEY_RENEWAL'): string => {
    const key = process.env[name];
    if (!key) {
        throw new Error(`Missing required environment variable: ${name}`);
    }
    return key;
};

/**
 * Read `issuedAt` before the check that allows the token, so a password reset in between still revokes
 * it.
 */
export const mintSessionToken = ({ accountId, familyId, signedInAt }: Login, issuedAt: number): string =>
    jwtProvider.sign(
        { sub: accountId, jti: cryptoModule.randomUUID(), ims: issuedAt, fid: familyId, ats: signedInAt },
        signingKey('SIGNING_KEY_PRIMARY'),
        { expiresIn: SESSION_TTL_SECONDS }
    );

export const mintRenewalToken = ({ accountId, familyId, signedInAt }: Login, jti: string, issuedAt: number): string =>
    jwtProvider.sign(
        { sub: accountId, jti, ims: issuedAt, fid: familyId, ats: signedInAt },
        signingKey('SIGNING_KEY_RENEWAL'),
        { expiresIn: RENEWAL_TTL_SECONDS }
    );

const verify = (token: unknown, key: string): jwtProvider.JwtPayload | null => {
    if (typeof token !== 'string' || token === '') {
        return null;
    }
    try {
        const payload = jwtProvider.verify(token, key, { algorithms: ['HS256'] });
        return typeof payload === 'string' ? null : payload;
    } catch {
        return null; // expired, tampered with, or signed with another key
    }
};

const claimsFrom = (payload: jwtProvider.JwtPayload | null): TokenClaims | null =>
    payload && payload.sub && payload.jti && payload.exp && typeof payload.ims === 'number'
    && typeof payload.fid === 'string' && typeof payload.ats === 'number'
        ? { sub: payload.sub, jti: payload.jti, exp: payload.exp, ims: payload.ims, fid: payload.fid, ats: payload.ats }
        : null;

/** Does not check revocation. */
export const verifySessionToken = (token: unknown): TokenClaims | null =>
    claimsFrom(verify(token, signingKey('SIGNING_KEY_PRIMARY')));

/** Does not check revocation. */
export const verifyRenewalToken = (token: unknown): TokenClaims | null => {
    const claims = claimsFrom(verify(token, signingKey('SIGNING_KEY_RENEWAL')));
    return claims && Date.now() - claims.ats < MAX_LOGIN_AGE_MS ? claims : null;
};

export const generateVerificationCode = (): string =>
    cryptoModule.randomInt(0, 1_000_000).toString().padStart(6, '0');

export const generateLinkToken = (): string => cryptoModule.randomBytes(32).toString('hex');

export const sha256Hex = (value: string): string =>
    cryptoModule.createHash('sha256').update(value).digest('hex');

export const constantTimeEqualHex = (a: string, b: string): boolean => {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    return left.length === right.length && left.length > 0 && cryptoModule.timingSafeEqual(left, right);
};
