import crypto from 'crypto';
import { CookieOptions, Request, Response } from 'express';
import { OTP_TTL_MS, RENEWAL_TTL_SECONDS, SESSION_TTL_SECONDS, isProduction } from '../config/env';
import { startTokenFamily } from './sessions';
import { mintRenewalToken, mintSessionToken } from './tokenUtils';

const sessionCookie = (): CookieOptions => ({
    httpOnly: true,
    secure: isProduction(),
    sameSite: 'strict',
    path: '/',
});

export const setSessionCookies = (res: Response, sessionToken: string, renewalToken: string): void => {
    res.cookie('sid_primary', sessionToken, { ...sessionCookie(), maxAge: SESSION_TTL_SECONDS * 1000 });
    res.cookie('sid_renewal', renewalToken, { ...sessionCookie(), maxAge: RENEWAL_TTL_SECONDS * 1000 });
};

export const clearSessionCookies = (res: Response): void => {
    res.clearCookie('sid_primary', sessionCookie());
    res.clearCookie('sid_renewal', sessionCookie());
};

export const startSession = async (res: Response, accountId: string, issuedAt: number): Promise<void> => {
    const login = { accountId, familyId: crypto.randomUUID(), signedInAt: issuedAt };
    const firstJti = crypto.randomUUID();
    await startTokenFamily(login.familyId, firstJti);
    setSessionCookies(res, mintSessionToken(login, issuedAt), mintRenewalToken(login, firstJti, issuedAt));
};

const LOGIN_CHALLENGE = 'login_challenge';
const challengeCookie = (): CookieOptions => ({ ...sessionCookie(), path: '/api/identity' });

/** Marks the browser that gave the right password. Only it can use the emailed code. */
export const setChallengeCookie = (res: Response, token: string): void => {
    res.cookie(LOGIN_CHALLENGE, token, { ...challengeCookie(), maxAge: OTP_TTL_MS });
};
export const readChallengeCookie = (req: Request): unknown => req.cookies?.[LOGIN_CHALLENGE];
export const clearChallengeCookie = (res: Response): void => {
    res.clearCookie(LOGIN_CHALLENGE, challengeCookie());
};
