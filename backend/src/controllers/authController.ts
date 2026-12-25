import { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import dbClient from '../config/db';
import passport from '../config/passport';
import {
    MAX_CODES_PER_HOUR,
    MAX_OTP_ATTEMPTS,
    MAX_RESET_EMAILS_PER_HOUR,
    MAX_WRONG_CODES_PER_DAY,
    OTP_TTL_MS,
    RECENT_LOGIN_MS,
    RESET_TTL_SECONDS,
    VERIFICATION_TTL_MS,
    frontendUrl,
    isGoogleConfigured,
} from '../config/env';
import { sessionOf } from '../middleware/authMiddleware';
import { destroyAsset } from '../services/assetService';
import { discardReservation } from '../services/uploadService';
import { resetAllowance, takeFromAllowance } from '../utils/allowance';
import {
    clearChallengeCookie,
    clearSessionCookies,
    readChallengeCookie,
    setChallengeCookie,
    setSessionCookies,
    startSession,
} from '../utils/cookies';
import { answerFault, isUniqueViolation, RequestRefused } from '../utils/faults';
import { sendMfaOtpEmail, sendPasswordResetEmail, sendUsesGoogleEmail, sendVerificationEmail } from '../utils/mailer';
import { hashSecret, verifyAgainstNothing, verifySecret } from '../utils/passwords';
import redisClient from '../utils/redis';
import {
    endTokenFamily,
    isTokenRevoked,
    revokeAllSessions,
    rotateTokenFamily,
} from '../utils/sessions';
import {
    generateLinkToken,
    generateVerificationCode,
    mintRenewalToken,
    mintSessionToken,
    sha256Hex,
    verifyRenewalToken,
} from '../utils/tokenUtils';
import { isNonEmptyString, isValidEmail, normalizeEmail, passwordProblem } from '../utils/validation';

const findAccountByEmail = (email: string) =>
    dbClient.account.findUnique({ where: { email_address: normalizeEmail(email) } });

/** Only the SHA-256 is stored, so reading Redis gives no usable reset links. */
const resetKey = (token: string): string => `reset:${sha256Hex(token)}`;
const openResetsKey = (accountId: string): string => `resets-of:${accountId}`;
const wrongCodes = (accountId: string): string => `wrong-codes:${accountId}`;

export const provisionAccount = async (req: Request, res: Response): Promise<void> => {
    try {
        const { identityClaim, secretKey } = req.body ?? {};
        if (!isNonEmptyString(identityClaim) || !isNonEmptyString(secretKey)) {
            throw new RequestRefused(400, 'Email and password are required.');
        }
        const email = normalizeEmail(identityClaim);
        if (!isValidEmail(email)) {
            throw new RequestRefused(400, 'Invalid email format.');
        }
        const problem = passwordProblem(secretKey);
        if (problem) {
            throw new RequestRefused(400, problem);
        }

        const taken = new RequestRefused(409, 'An account with this email already exists.');
        if (await findAccountByEmail(email)) {
            throw taken;
        }

        const verificationToken = generateLinkToken();
        const account = await dbClient.account.create({
            data: {
                email_address: email,
                credential_hash: await hashSecret(secretKey),
                verification_token: sha256Hex(verificationToken),
                token_expires_at: new Date(Date.now() + VERIFICATION_TTL_MS),
            },
        }).catch((fault: unknown) => {
            // Two sign-ups for one address raced past the check above.
            throw isUniqueViolation(fault) ? taken : fault;
        });

        try {
            await sendVerificationEmail(account.email_address, verificationToken);
        } catch (mailFault) {
            // Without its link the account is useless and would block a second try, so remove it.
            console.error('Verification email failed:', mailFault);
            await dbClient.account.deleteMany({ where: { id: account.id, is_verified: false } });
            throw new RequestRefused(502, 'The verification email could not be sent. Please try again.');
        }

        res.status(201).json({ status: 'Account provisioned successfully. Please check your email to verify your identity.' });
    } catch (fault) {
        answerFault(res, fault, 'The account could not be created. Please try again.');
    }
};

export const verifyEmail = async (req: Request, res: Response): Promise<void> => {
    try {
        const token: unknown = req.body?.token;
        const account = isNonEmptyString(token, 128)
            ? await dbClient.account.findUnique({ where: { verification_token: sha256Hex(token) } })
            : null;
        if (!account) {
            throw new RequestRefused(400, 'This link is not valid, or it has already been used.');
        }
        if (account.token_expires_at && new Date() > account.token_expires_at) {
            throw new RequestRefused(403,
                'This verification link has expired. Use "Forgot password" to confirm your email and set a password.');
        }

        await dbClient.account.update({
            where: { id: account.id },
            data: { is_verified: true, verification_token: null, token_expires_at: null },
        });
        res.status(200).json({ status: 'Identity claim verified successfully. You may now initiate a session.' });
    } catch (fault) {
        answerFault(res, fault, 'The email could not be confirmed. Please try again.');
    }
};

export const initiateSession = async (req: Request, res: Response): Promise<void> => {
    try {
        const { identityClaim, secretKey } = req.body ?? {};
        if (!isNonEmptyString(identityClaim, 254) || !isNonEmptyString(secretKey)) {
            throw new RequestRefused(400, 'Email and password are required.');
        }

        // Google accounts have no password. They get the same answer, after the same work, as an
        // unknown address.
        const account = await findAccountByEmail(identityClaim);
        const passwordIsRight = account && account.auth_provider !== 'google'
            ? await verifySecret(account.credential_hash, secretKey)
            : await verifyAgainstNothing(secretKey);
        if (!account || !passwordIsRight) {
            throw new RequestRefused(401, 'Wrong email or password.');
        }
        if (!account.is_verified) {
            throw new RequestRefused(403, 'Confirm your email first, with the link we sent you.');
        }

        if (!(await takeFromAllowance(`codes:${account.id}`, MAX_CODES_PER_HOUR, 60 * 60))) {
            throw new RequestRefused(429, 'Too many codes were requested for this account. Try again in an hour.');
        }

        const verificationCode = generateVerificationCode();
        const browserToken = generateLinkToken();
        const challenge_hash = await hashSecret(verificationCode);

        // Only the newest code is valid. The lock makes two logins at the same moment take turns.
        await dbClient.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${account.id} FOR UPDATE`;
            await tx.authChallenge.deleteMany({ where: { account_id: account.id } });
            await tx.authChallenge.create({
                data: {
                    account_id: account.id,
                    challenge_hash,
                    browser_hash: sha256Hex(browserToken),
                    expires_at: new Date(Date.now() + OTP_TTL_MS),
                },
            });
        });

        await sendMfaOtpEmail(account.email_address, verificationCode);
        setChallengeCookie(res, browserToken);
        res.status(200).json({ status: 'MFA challenge dispatched', referenceClaim: account.email_address });
    } catch (fault) {
        answerFault(res, fault, 'Sign-in failed. Please try again.');
    }
};

/** Only the browser that gave the password can try a code, so a stranger cannot use up the guesses. */
export const finalizeSession = async (req: Request, res: Response): Promise<void> => {
    try {
        const issuedAt = Date.now(); // before the code is checked: see mintSessionToken
        const { challengeResponse } = req.body ?? {};
        if (!isNonEmptyString(challengeResponse, 16)) {
            throw new RequestRefused(400, 'The login code is required.');
        }

        const browserToken = readChallengeCookie(req);
        const challenge = isNonEmptyString(browserToken, 128)
            ? await dbClient.authChallenge.findUnique({
                where: { browser_hash: sha256Hex(browserToken) },
                include: { account: { select: { id: true, email_address: true } } },
            })
            : null;
        if (!challenge) {
            throw new RequestRefused(400, 'That code is no longer valid. Please sign in again.');
        }
        const { account } = challenge;
        const useUpCode = () => dbClient.authChallenge.deleteMany({ where: { id: challenge.id } });

        if (new Date() > challenge.expires_at) {
            await useUpCode();
            throw new RequestRefused(403, 'That code has expired. Please sign in again to get a new one.');
        }

        // A single conditional UPDATE, so parallel requests cannot get extra guesses.
        const reserved = await dbClient.authChallenge.updateMany({
            where: { id: challenge.id, attempts: { lt: MAX_OTP_ATTEMPTS } },
            data: { attempts: { increment: 1 } },
        });
        if (reserved.count === 0) {
            await useUpCode();
            throw new RequestRefused(429, 'Too many incorrect codes. Please sign in again to get a new code.');
        }
        // Counted per account as well, or starting over would give new guesses.
        if (!(await takeFromAllowance(wrongCodes(account.id), MAX_WRONG_CODES_PER_DAY, 24 * 60 * 60))) {
            await useUpCode();
            throw new RequestRefused(429, 'Too many incorrect codes for this account today. Reset your password, or try again tomorrow.');
        }

        // If another request used the same code first, this one loses.
        const codeIsRight = await verifySecret(challenge.challenge_hash, challengeResponse);
        if (!codeIsRight || (await useUpCode()).count === 0) {
            throw new RequestRefused(401, 'Wrong code.');
        }

        await resetAllowance(wrongCodes(account.id));
        await startSession(res, account.id, issuedAt);
        clearChallengeCookie(res);
        res.status(200).json({ identity: { identifier: account.id, claim: account.email_address } });
    } catch (fault) {
        answerFault(res, fault, 'The code could not be checked. Please try again.');
    }
};

const loginPage = (error: string): string => `${frontendUrl()}/auth/identify?error=${error}`;

export const startGoogleSignIn = (req: Request, res: Response, next: NextFunction): void => {
    if (!isGoogleConfigured()) {
        res.redirect(loginPage('oauth_not_configured'));
        return;
    }
    passport.authenticate('google', { session: false })(req, res, next);
};

export const finishGoogleSignIn = (req: Request, res: Response, next: NextFunction): void => {
    if (!isGoogleConfigured()) {
        res.redirect(loginPage('oauth_not_configured'));
        return;
    }
    const finish = async (fault: unknown, account?: { id: string } | false | null): Promise<void> => {
        try {
            if (fault || !account) {
                console.warn('[Security] Google sign-in refused:', fault instanceof Error ? fault.message : 'not completed');
                res.redirect(loginPage('oauth_failed'));
                return;
            }
            // Read now, not earlier: linking an account a moment ago ended all its older sessions.
            await startSession(res, account.id, Date.now());
            res.redirect(`${frontendUrl()}/workspace`);
        } catch (sessionFault) {
            console.error('Google sign-in error:', sessionFault);
            res.redirect(loginPage('oauth_failed'));
        }
    };
    passport.authenticate('google', { session: false }, finish)(req, res, next);
};

export const describeAccount = async (_req: Request, res: Response): Promise<void> => {
    try {
        const account = await dbClient.account.findUnique({
            where: { id: sessionOf(res).sub },
            select: { email_address: true, auth_provider: true },
        });
        if (!account) {
            throw new RequestRefused(401, 'This account no longer exists.');
        }
        res.status(200).json({ email: account.email_address, has_password: account.auth_provider !== 'google' });
    } catch (fault) {
        answerFault(res, fault, 'Your account could not be loaded. Please try again.');
    }
};

export const signInOptions = (_req: Request, res: Response): void => {
    res.status(200).json({ google: isGoogleConfigured() });
};

export const deleteAccount = async (req: Request, res: Response): Promise<void> => {
    try {
        const { sub: accountId, ats: signedInAt } = sessionOf(res);
        const account = await dbClient.account.findUnique({ where: { id: accountId } });
        if (!account) {
            throw new RequestRefused(401, 'This account no longer exists.');
        }
        if (account.auth_provider === 'google') {
            if (Date.now() - signedInAt > RECENT_LOGIN_MS) {
                throw new RequestRefused(403, 'Sign out, sign in with Google again, and then delete the account within 10 minutes.');
            }
        } else {
            // Limited, so a stolen session cannot be used to guess the password here.
            if (!(await takeFromAllowance(`delete-tries:${accountId}`, 5, 60 * 60))) {
                throw new RequestRefused(429, 'Too many wrong passwords. Try again in an hour.');
            }
            const password: unknown = req.body?.secretKey;
            if (!isNonEmptyString(password) || !(await verifySecret(account.credential_hash, password))) {
                throw new RequestRefused(403, 'That is not your password.');
            }
        }

        // Files first: if storage is down, stop, or they would stay behind with no owner.
        const assets = await dbClient.vaultAsset.findMany({
            where: { owner_id: accountId },
            select: { id: true, s3_object_key: true },
        });
        for (const asset of assets) {
            if (!(await destroyAsset(asset))) {
                throw new RequestRefused(502, 'Storage is unavailable. Please try again shortly.');
            }
        }

        for (const reservation of await dbClient.uploadReservation.findMany({ where: { owner_id: accountId } })) {
            await discardReservation(reservation);
        }

        // Cascades to tickets and login codes.
        await dbClient.account.deleteMany({ where: { id: accountId } });

        await revokeAllSessions(accountId);
        clearSessionCookies(res);
        res.status(200).json({ status: 'Account deleted' });
    } catch (fault) {
        answerFault(res, fault, 'The account could not be deleted. Please try again.');
    }
};

export const renewSession = async (req: Request, res: Response): Promise<void> => {
    const refuse = (): void => {
        clearSessionCookies(res);
        res.status(401).json({ fault: 'Renewal state invalid' });
    };
    try {
        const issuedAt = Date.now(); // before the revocation check: see mintSessionToken
        const claims = verifyRenewalToken(req.cookies?.sid_renewal);
        if (!claims || (await isTokenRevoked(claims))) {
            return refuse();
        }
        const account = await dbClient.account.findUnique({ where: { id: claims.sub }, select: { id: true } });
        if (!account) {
            return refuse();
        }

        const rotation = await rotateTokenFamily(claims.fid, claims.jti, crypto.randomUUID());
        if (rotation.outcome !== 'rotated') {
            if (rotation.outcome === 'reuse-detected') {
                console.warn(`[Security] A used renewal token was presented again for account ${account.id}; that login has been ended.`);
            }
            return refuse();
        }

        const login = { accountId: account.id, familyId: claims.fid, signedInAt: claims.ats };
        setSessionCookies(
            res,
            mintSessionToken(login, issuedAt),
            mintRenewalToken(login, rotation.validJti, issuedAt)
        );
        res.status(200).json({ status: 'Session parameters renewed' });
    } catch (systemFault) {
        // The cookies stay: the token may well be fine, and the next try can succeed.
        console.error('Renewal error:', systemFault);
        res.status(503).json({ fault: 'Session store unavailable' });
    }
};

export const requestPasswordReset = async (req: Request, res: Response): Promise<void> => {
    try {
        const { email } = req.body ?? {};
        if (!isNonEmptyString(email, 254)) {
            throw new RequestRefused(400, 'Email is required.');
        }

        const account = await findAccountByEmail(email);
        // Over the limit the answer stays the same, but no email is sent.
        if (account && (await takeFromAllowance(`reset-emails:${account.id}`, MAX_RESET_EMAILS_PER_HOUR, 60 * 60))) {
            // A mail failure is logged, not shown: it would reveal that the account exists.
            try {
                if (account.auth_provider === 'google') {
                    await sendUsesGoogleEmail(account.email_address);
                } else {
                    const resetToken = generateLinkToken();
                    await redisClient.multi()
                        .setex(resetKey(resetToken), RESET_TTL_SECONDS, account.id)
                        .sadd(openResetsKey(account.id), resetKey(resetToken))
                        .expire(openResetsKey(account.id), RESET_TTL_SECONDS)
                        .exec();
                    await sendPasswordResetEmail(account.email_address, resetToken);
                }
            } catch (mailFault) {
                console.error('Password reset email failed:', mailFault);
            }
        }

        // The same answer whether or not the account exists.
        res.status(200).json({ status: 'If that account exists, a reset link was sent.' });
    } catch (fault) {
        answerFault(res, fault, 'The request failed. Please try again.');
    }
};

export const executePasswordReset = async (req: Request, res: Response): Promise<void> => {
    try {
        const { token, newPassword } = req.body ?? {};
        if (!isNonEmptyString(token, 128) || !isNonEmptyString(newPassword)) {
            throw new RequestRefused(400, 'Token and new password are required.');
        }
        const problem = passwordProblem(newPassword);
        if (problem) {
            throw new RequestRefused(400, problem);
        }

        const invalid = new RequestRefused(400, 'This link has expired or was already used. Ask for a new one.');
        if (!(await redisClient.exists(resetKey(token)))) {
            throw invalid;
        }
        const credential_hash = await hashSecret(newPassword);

        // Read and deleted in one step, so a link works once. It comes after the hashing, so a busy
        // server does not cost the user their link.
        const accountId = await redisClient.getdel(resetKey(token));
        if (!accountId) {
            throw invalid;
        }

        // The link proves the person reads this mailbox, so it also verifies the address.
        const updated = await dbClient.account.updateMany({
            where: { id: accountId, auth_provider: 'local' },
            data: { credential_hash, is_verified: true, verification_token: null, token_expires_at: null },
        });
        if (updated.count === 0) {
            throw invalid;
        }

        const otherLinks = await redisClient.smembers(openResetsKey(accountId));
        await redisClient.del(openResetsKey(accountId), ...otherLinks);
        await resetAllowance(wrongCodes(accountId));

        // Login codes go first, so none can start a session after the revocation.
        await dbClient.authChallenge.deleteMany({ where: { account_id: accountId } });
        await revokeAllSessions(accountId);

        res.status(200).json({ status: 'Password has been successfully reset.' });
    } catch (fault) {
        answerFault(res, fault, 'The password could not be changed. Please try again.');
    }
};

export const terminateSession = async (_req: Request, res: Response): Promise<void> => {
    try {
        await endTokenFamily(sessionOf(res).fid);
    } catch (err) {
        console.error('Failed to end the login on logout:', err);
        clearSessionCookies(res);
        res.status(503).json({ fault: 'Could not sign you out completely. Please try again.' });
        return;
    }
    clearSessionCookies(res);
    res.status(200).json({ status: 'Session terminated securely' });
};
