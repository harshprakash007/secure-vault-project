import crypto from 'crypto';
import { CookieOptions, Request } from 'express';
import jwtProvider from 'jsonwebtoken';
import { isProduction } from './env';

/**
 * Ties a Google sign-in to the browser that started it, so a prepared link cannot sign anyone in to
 * another person's account. passport picks the methods below by their number of parameters.
 */

const COOKIE = 'google_sign_in';
const LIFETIME_SECONDS = 10 * 60;

const cookieOptions = (): CookieOptions => ({
    httpOnly: true,
    secure: isProduction(),
    // Lax, not Strict: the browser arrives at the callback from accounts.google.com.
    sameSite: 'lax',
    path: '/api/identity/google',
});

// A key of its own, so this cookie can never be mistaken for a session token or the reverse.
const signingKey = (): string =>
    crypto.createHmac('sha256', process.env.SIGNING_KEY_PRIMARY as string).update('google-sign-in-state').digest('hex');

type StoreDone = (err: Error | null, state?: string) => void;
type VerifyDone = (err: Error | null, verifier?: string | false, info?: { message: string }) => void;

export const googleStateStore = {
    store(req: Request, verifier: string, _state: unknown, _meta: unknown, done: StoreDone): void {
        const state = crypto.randomBytes(32).toString('hex');
        const token = jwtProvider.sign({ state, verifier }, signingKey(), { expiresIn: LIFETIME_SECONDS });
        req.res?.cookie(COOKIE, token, { ...cookieOptions(), maxAge: LIFETIME_SECONDS * 1000 });
        done(null, state);
    },

    verify(req: Request, state: unknown, _meta: unknown, done: VerifyDone): void {
        const refused = { message: 'This sign-in was not started in this browser, or took too long.' };
        const cookie: unknown = req.cookies?.[COOKIE];
        req.res?.clearCookie(COOKIE, cookieOptions());
        if (typeof cookie !== 'string' || typeof state !== 'string') {
            return done(null, false, refused);
        }
        try {
            const saved = jwtProvider.verify(cookie, signingKey(), { algorithms: ['HS256'] });
            if (typeof saved !== 'string' && saved.state === state && typeof saved.verifier === 'string') {
                return done(null, saved.verifier);
            }
        } catch {
            // Expired or tampered with: refused below.
        }
        return done(null, false, refused);
    },
};
