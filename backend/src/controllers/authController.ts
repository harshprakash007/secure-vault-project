import { Request, Response } from 'express';
import argon2 from 'argon2';
import jwtProvider from 'jsonwebtoken';
import crypto from 'crypto';
import dbClient from '../config/db';
import { mintSessionToken, mintRenewalToken, generateVerificationCode, secureHashPayload } from '../utils/tokenUtils';
import { sendVerificationEmail, sendMfaOtpEmail, sendPasswordResetEmail } from '../utils/mailer';
import redisClient from '../utils/redis';
import passport from 'passport';
import '../config/passport';

const sessionCookieConfig = {
    httpOnly: true,
    secure: process.env.RUNTIME_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
};


interface ProvisionRequest {
    identityClaim: string;
    secretKey: string;
}

interface InitiateRequest {
    identityClaim: string;
    secretKey: string;
}

interface FinalizeRequest {
    referenceClaim: string;
    challengeResponse: string;
}

interface AuthenticatedRequest extends Request {
    sessionIdentity?: { sub: string, jti?: string };
    user?: any;
}


export const provisionAccount = async (req: Request<{}, {}, ProvisionRequest>, res: Response): Promise<void | Response> => {
    try {
        const { identityClaim, secretKey } = req.body;


        if (!identityClaim || !secretKey) {
            return res.status(400).json({ fault: 'Email and password are required.' });
        }

        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(identityClaim)) {
            return res.status(400).json({ fault: 'Invalid email format.' });
        }

        if (secretKey.length < 8) {
            return res.status(400).json({ fault: 'Password must be at least 8 characters.' });
        }

        const hasUppercase = /[A-Z]/.test(secretKey);
        const hasLowercase = /[a-z]/.test(secretKey);
        const hasNumber = /[0-9]/.test(secretKey);
        if (!hasUppercase || !hasLowercase || !hasNumber) {
            return res.status(400).json({ fault: 'Password must include uppercase, lowercase, and a number.' });
        }


        const existingRecord = await dbClient.account.findFirst({
            where: {
                email_address: {
                    equals: identityClaim,
                    mode: 'insensitive'
                }
            }
        });

        if (existingRecord) {
            return res.status(409).json({ fault: 'Identity claim already registered' });
        }

        const credential_hash = await secureHashPayload(secretKey);

        const verificationToken = crypto.randomBytes(32).toString('hex');
        const tokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

        const newAccount = await dbClient.account.create({
            data: {
                email_address: identityClaim,
                credential_hash,
                is_verified: false,
                verification_token: verificationToken,
                token_expires_at: tokenExpiresAt,
                auth_provider: 'local'
            }
        });

        await sendVerificationEmail(newAccount.email_address, verificationToken);

        res.status(201).json({ status: 'Account provisioned successfully. Please check your email to verify your identity.' });
    } catch (systemFault) {
        console.error('Provisioning error:', systemFault);
        res.status(500).json({ fault: 'Internal provider error during provisioning' });
    }
};

export const verifyEmail = async (req: Request, res: Response): Promise<void | Response> => {
    try {
        const token = req.params.token as string;

        const accountRecord = await dbClient.account.findUnique({
            where: { verification_token: token }
        });

        if (!accountRecord) {
            return res.status(400).json({ fault: 'State mismatch: Invalid or expired verification token.' });
        }

        if (accountRecord.token_expires_at && new Date() > accountRecord.token_expires_at) {
            return res.status(403).json({ fault: 'Verification validity window expired. Please request a new link.' });
        }

        await dbClient.account.update({
            where: { id: accountRecord.id },
            data: {
                is_verified: true,
                verification_token: null,
                token_expires_at: null
            }
        });

        res.status(200).json({ status: 'Identity claim verified successfully. You may now initiate a session.' });
    } catch (systemFault) {
        console.error('Verification error:', systemFault);
        res.status(500).json({ fault: 'Internal provider error during verification' });
    }
};

export const initiateSession = async (req: Request<{}, {}, InitiateRequest>, res: Response): Promise<void | Response> => {
    try {
        const { identityClaim, secretKey } = req.body;
        const accountRecord = await dbClient.account.findFirst({
            where: {
                email_address: {
                    equals: identityClaim,
                    mode: 'insensitive'
                }
            }
        });

        if (!accountRecord) return res.status(401).json({ fault: 'Identity verification failed' });

        if (accountRecord.auth_provider === 'google' && !accountRecord.credential_hash) {
            return res.status(400).json({ fault: 'Please sign in using Google.' });
        }

        if (!accountRecord.is_verified) {
            return res.status(403).json({ fault: 'Identity claim pending verification. Please check your email.' });
        }

        if (!accountRecord.credential_hash) {
            return res.status(400).json({ fault: 'Invalid credential configuration.' });
        }

        const isCredentialValid = await argon2.verify(accountRecord.credential_hash, secretKey);
        if (!isCredentialValid) return res.status(401).json({ fault: 'Identity verification failed' });

        const verificationCode = generateVerificationCode();
        const challenge_hash = await secureHashPayload(verificationCode);
        const expires_at = new Date(Date.now() + 5 * 60 * 1000);

        await dbClient.authChallenge.create({
            data: { account_id: accountRecord.id, challenge_hash, expires_at }
        });

        await sendMfaOtpEmail(accountRecord.email_address, verificationCode);

        if (process.env.RUNTIME_ENV !== 'production') {
            console.info(`[MFA Dispatch] Payload for ${identityClaim}: ${verificationCode}`);
        }

        res.status(200).json({ status: 'MFA challenge dispatched', referenceClaim: accountRecord.email_address });
    } catch (systemFault) {
        console.error('Session initiation error:', systemFault);
        res.status(500).json({ fault: 'Internal provider error during session initiation' });
    }
};

export const finalizeSession = async (req: Request<{}, {}, FinalizeRequest>, res: Response): Promise<void | Response> => {
    try {
        const { referenceClaim, challengeResponse } = req.body;

        const accountRecord = await dbClient.account.findFirst({
            where: {
                email_address: {
                    equals: referenceClaim,
                    mode: 'insensitive'
                }
            }
        });
        if (!accountRecord) return res.status(400).json({ fault: 'State mismatch: Identity not found' });

        const activeChallenge = await dbClient.authChallenge.findFirst({
            where: { account_id: accountRecord.id },
            orderBy: { expires_at: 'desc' }
        });

        if (!activeChallenge) return res.status(400).json({ fault: 'No active MFA challenge' });
        if (new Date() > activeChallenge.expires_at) return res.status(403).json({ fault: 'Challenge validity window expired' });

        const isChallengeMet = await argon2.verify(activeChallenge.challenge_hash, challengeResponse);
        if (!isChallengeMet) return res.status(401).json({ fault: 'MFA challenge response invalid' });

        await dbClient.authChallenge.deleteMany({ where: { account_id: accountRecord.id } });

        const primaryToken = mintSessionToken(accountRecord.id);
        const renewalToken = mintRenewalToken(accountRecord.id);

        res.cookie('sid_primary', primaryToken, { ...sessionCookieConfig, maxAge: 15 * 60 * 1000 });
        res.cookie('sid_renewal', renewalToken, { ...sessionCookieConfig, maxAge: 7 * 24 * 60 * 60 * 1000 });

        res.status(200).json({
            identity: { identifier: accountRecord.id, claim: accountRecord.email_address }
        });
    } catch (systemFault) {
        res.status(500).json({ fault: 'Internal provider error during challenge verification' });
    }
};

export const googleCallback = (req: AuthenticatedRequest, res: Response): void => {
    try {
        const accountRecord = req.user;
        if (!accountRecord || !accountRecord.id) {
            res.redirect(`${process.env.FRONTEND_URL}/login?error=oauth_failed`);
            return;
        }

        const primaryToken = mintSessionToken(accountRecord.id);
        const renewalToken = mintRenewalToken(accountRecord.id);

        res.cookie('sid_primary', primaryToken, { ...sessionCookieConfig, maxAge: 15 * 60 * 1000 });
        res.cookie('sid_renewal', renewalToken, { ...sessionCookieConfig, maxAge: 7 * 24 * 60 * 60 * 1000 });

        res.redirect(`${process.env.FRONTEND_URL}/workspace`);
    } catch (systemFault) {
        console.error('OAuth Callback Error:', systemFault);
        res.redirect(`${process.env.FRONTEND_URL}/login?error=oauth_failed`);
    }
};

export const deleteAccount = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;

        // Find all assets to delete their physical files
        const assets = await dbClient.vaultAsset.findMany({ where: { owner_id: ownerId } });
        
        const bucketName = process.env.S3_BUCKET_NAME || 'vault-assets';
        const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
        const s3Client = require('../utils/s3').default;

        for (const asset of assets) {
            await s3Client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: asset.s3_object_key })).catch(console.error);
        }

        // Delete the account (this will cascade delete DB records for assets, tickets, challenges)
        await dbClient.account.delete({ where: { id: ownerId } });

        if (req.sessionIdentity?.jti) {
            await redisClient.setex(`blacklist:${req.sessionIdentity.jti}`, 15 * 60, 'revoked');
        }

        res.clearCookie('sid_primary', sessionCookieConfig);
        res.clearCookie('sid_renewal', sessionCookieConfig);

        res.status(200).json({ status: 'Account deleted' });
    } catch (systemFault) {
        console.error('Delete account error:', systemFault);
        res.status(500).json({ fault: 'Internal error while deleting account' });
    }
};

export const renewSession = async (req: Request, res: Response): Promise<void | Response> => {
    const { sid_renewal } = req.cookies;
    if (!sid_renewal) return res.status(401).json({ fault: 'Renewal state missing' });

    try {
        const decodedPayload = jwtProvider.verify(sid_renewal, process.env.SIGNING_KEY_RENEWAL as string) as jwtProvider.JwtPayload;
        if (!decodedPayload.sub) throw new Error('Invalid token payload');

        const newPrimaryToken = mintSessionToken(decodedPayload.sub);

        res.cookie('sid_primary', newPrimaryToken, { ...sessionCookieConfig, maxAge: 15 * 60 * 1000 });
        res.status(200).json({ status: 'Session parameters renewed' });
    } catch (validationFault) {
        res.clearCookie('sid_primary', sessionCookieConfig);
        res.clearCookie('sid_renewal', sessionCookieConfig);
        res.status(401).json({ fault: 'Renewal state invalid' });
    }
};

export const requestPasswordReset = async (req: Request, res: Response) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ fault: 'Email is required.' });

        const account = await dbClient.account.findFirst({ 
            where: { 
                email_address: {
                    equals: email,
                    mode: 'insensitive'
                } 
            } 
        });
        if (!account || account.auth_provider === 'google') {
            return res.status(200).json({ status: 'If that account exists, a reset link was sent.' });
        }

        const resetToken = crypto.randomBytes(32).toString('hex');
        await redisClient.setex(`reset:${resetToken}`, 15 * 60, account.id); // 15 mins expiry

        await sendPasswordResetEmail(account.email_address, resetToken);

        res.status(200).json({ status: 'If that account exists, a reset link was sent.' });
    } catch (err) {
        console.error('Password reset request error:', err);
        res.status(500).json({ fault: 'Internal error processing request.' });
    }
};

export const executePasswordReset = async (req: Request, res: Response) => {
    try {
        const { token, newPassword } = req.body;
        if (!token || !newPassword) return res.status(400).json({ fault: 'Token and new password are required.' });

        // Basic validation
        if (newPassword.length < 12) return res.status(400).json({ fault: 'Password must be at least 12 characters.' });

        const accountId = await redisClient.get(`reset:${token}`);
        if (!accountId) {
            return res.status(400).json({ fault: 'Invalid or expired password reset token.' });
        }

        const newHash = await argon2.hash(newPassword);

        await dbClient.account.update({
            where: { id: accountId },
            data: { credential_hash: newHash }
        });

        // Consume the token so it can't be used again
        await redisClient.del(`reset:${token}`);

        res.status(200).json({ status: 'Password has been successfully reset.' });
    } catch (err) {
        console.error('Execute password reset error:', err);
        res.status(500).json({ fault: 'Internal error resetting password.' });
    }
};

export const terminateSession = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        if (req.sessionIdentity?.jti) {
            // Blacklist the token in Redis for 15 minutes (its max lifespan)
            await redisClient.setex(`blacklist:${req.sessionIdentity.jti}`, 15 * 60, 'revoked');
        }
    } catch (err) {
        console.error('Failed to blacklist token:', err);
    }

    res.clearCookie('sid_primary', sessionCookieConfig);
    res.clearCookie('sid_renewal', sessionCookieConfig);
    res.status(200).json({ status: 'Session terminated securely' });
};
