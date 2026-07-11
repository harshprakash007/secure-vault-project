// @ts-nocheck
import { Request, Response } from 'express';
import hashingProvider from 'bcryptjs';
import jwtProvider from 'jsonwebtoken';
import crypto from 'crypto';
import dbClient from '../config/db';
import { mintSessionToken, mintRenewalToken, generateVerificationCode, secureHashPayload } from '../utils/tokenUtils';
import { sendVerificationEmail, sendMfaOtpEmail } from '../utils/mailer'; // <-- Updated import
import passport from 'passport';
import '../config/passport';

const sessionCookieConfig = {
    httpOnly: true,
    secure: process.env.RUNTIME_ENV === 'production',
    sameSite: 'strict' as const, // Must assert literal type for sameSite
    path: '/',
};

// --- Request Body Interfaces ---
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

interface TicketRequest {
    asset_id: string;
    recipient_identity?: string;
    valid_hours?: number;
}

// --- Extended Request Interfaces for Middleware ---
interface AuthenticatedRequest extends Request {
    sessionIdentity?: { sub: string };
    user?: any;
}


export const provisionAccount = async (req: Request<{}, {}, ProvisionRequest>, res: Response): Promise<void | Response> => {
    try {
        const { identityClaim, secretKey } = req.body;
        const existingRecord = await dbClient.account.findUnique({ where: { email_address: identityClaim } });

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
        const { token } = req.params;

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
        const accountRecord = await dbClient.account.findUnique({ where: { email_address: identityClaim } });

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

        const isCredentialValid = await hashingProvider.compare(secretKey, accountRecord.credential_hash);
        if (!isCredentialValid) return res.status(401).json({ fault: 'Identity verification failed' });

        const verificationCode = generateVerificationCode();
        const challenge_hash = await secureHashPayload(verificationCode);
        const expires_at = new Date(Date.now() + 5 * 60 * 1000);

        await dbClient.authChallenge.create({
            data: { account_id: accountRecord.id, challenge_hash, expires_at }
        });

        // 👇 Sends the OTP email here 👇
        await sendMfaOtpEmail(accountRecord.email_address, verificationCode);

        console.info(`[MFA Dispatch] Payload for ${identityClaim}: ${verificationCode}`);

        res.status(200).json({ status: 'MFA challenge dispatched', referenceClaim: accountRecord.email_address });
    } catch (systemFault) {
        console.error('Session initiation error:', systemFault);
        res.status(500).json({ fault: 'Internal provider error during session initiation' });
    }
};

export const finalizeSession = async (req: Request<{}, {}, FinalizeRequest>, res: Response): Promise<void | Response> => {
    try {
        const { referenceClaim, challengeResponse } = req.body;

        const accountRecord = await dbClient.account.findUnique({ where: { email_address: referenceClaim } });
        if (!accountRecord) return res.status(400).json({ fault: 'State mismatch: Identity not found' });

        const activeChallenge = await dbClient.authChallenge.findFirst({
            where: { account_id: accountRecord.id },
            orderBy: { expires_at: 'desc' }
        });

        if (!activeChallenge) return res.status(400).json({ fault: 'No active MFA challenge' });
        if (new Date() > activeChallenge.expires_at) return res.status(403).json({ fault: 'Challenge validity window expired' });

        const isChallengeMet = await hashingProvider.compare(challengeResponse, activeChallenge.challenge_hash);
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

export const terminateSession = (req: Request, res: Response): void => {
    res.clearCookie('sid_primary', sessionCookieConfig);
    res.clearCookie('sid_renewal', sessionCookieConfig);
    res.status(200).json({ status: 'Session terminated' });
};

export const generateAccessTicket = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        const { asset_id, recipient_identity, valid_hours } = req.body as TicketRequest;

        if (!req.sessionIdentity) {
            return res.status(401).json({ fault: 'Unauthorized request.' });
        }

        const ownerId = req.sessionIdentity.sub;

        const asset = await dbClient.vaultAsset.findFirst({
            where: { id: asset_id, owner_id: ownerId }
        });

        if (!asset) {
            return res.status(404).json({ fault: 'Asset not found or access denied.' });
        }

        const hours = valid_hours || 24;
        const validUntil = new Date(Date.now() + hours * 60 * 60 * 1000);

        const ticket = await dbClient.accessTicket.create({
            data: {
                asset_id: asset.id,
                recipient_identity: recipient_identity || 'Anonymous',
                valid_until: validUntil
            }
        });

        res.status(201).json({
            status: 'Ticket generated',
            ticket_id: ticket.id,
            valid_until: ticket.valid_until
        });

    } catch (systemFault) {
        console.error('Ticket generation failed:', systemFault);
        res.status(500).json({ fault: 'Internal provider error during ticket generation.' });
    }
};
