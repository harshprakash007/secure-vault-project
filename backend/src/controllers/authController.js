const hashingProvider = require('bcryptjs');
const jwtProvider = require('jsonwebtoken');
const dbClient = require('../config/db');
const { mintSessionToken, mintRenewalToken, generateVerificationCode, secureHashPayload } = require('../utils/tokenUtils');

const sessionCookieConfig = {
    httpOnly: true,
    secure: process.env.RUNTIME_ENV === 'production',
    sameSite: 'strict',
    path: '/',
};

exports.provisionAccount = async (req, res) => {
    try {
        const { identityClaim, secretKey } = req.body;
        const existingRecord = await dbClient.account.findUnique({ where: { email_address: identityClaim } });

        if (existingRecord) {
            return res.status(409).json({ fault: 'Identity claim already registered' });
        }

        const credential_hash = await secureHashPayload(secretKey);

        await dbClient.account.create({
            data: { email_address: identityClaim, credential_hash }
        });

        res.status(201).json({ status: 'Account provisioned successfully' });
    } catch (systemFault) {
        res.status(500).json({ fault: 'Internal provider error during provisioning' });
    }
};

exports.initiateSession = async (req, res) => {
    try {
        const { identityClaim, secretKey } = req.body;
        const accountRecord = await dbClient.account.findUnique({ where: { email_address: identityClaim } });

        if (!accountRecord) return res.status(401).json({ fault: 'Identity verification failed' });

        const isCredentialValid = await hashingProvider.compare(secretKey, accountRecord.credential_hash);
        if (!isCredentialValid) return res.status(401).json({ fault: 'Identity verification failed' });

        const verificationCode = generateVerificationCode();
        const challenge_hash = await secureHashPayload(verificationCode);
        const expires_at = new Date(Date.now() + 5 * 60 * 1000);

        await dbClient.authChallenge.create({
            data: { account_id: accountRecord.id, challenge_hash, expires_at }
        });

        console.info(`[MFA Dispatch] Payload for ${identityClaim}: ${verificationCode}`);

        res.status(200).json({ status: 'MFA challenge dispatched', referenceClaim: accountRecord.email_address });
    } catch (systemFault) {
        res.status(500).json({ fault: 'Internal provider error during session initiation' });
    }
};

exports.finalizeSession = async (req, res) => {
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

exports.renewSession = async (req, res) => {
    const { sid_renewal } = req.cookies;
    if (!sid_renewal) return res.status(401).json({ fault: 'Renewal state missing' });

    try {
        const decodedPayload = jwtProvider.verify(sid_renewal, process.env.SIGNING_KEY_RENEWAL);
        const newPrimaryToken = mintSessionToken(decodedPayload.sub);

        res.cookie('sid_primary', newPrimaryToken, { ...sessionCookieConfig, maxAge: 15 * 60 * 1000 });
        res.status(200).json({ status: 'Session parameters renewed' });
    } catch (validationFault) {
        res.clearCookie('sid_primary', sessionCookieConfig);
        res.clearCookie('sid_renewal', sessionCookieConfig);
        res.status(401).json({ fault: 'Renewal state invalid' });
    }
};

exports.terminateSession = (req, res) => {
    res.clearCookie('sid_primary', sessionCookieConfig);
    res.clearCookie('sid_renewal', sessionCookieConfig);
    res.status(200).json({ status: 'Session terminated' });
};


// NEW: Generate a secure, time-limited access ticket
exports.generateAccessTicket = async (req, res) => {
    try {
        const { asset_id, recipient_identity, valid_hours } = req.body;
        const ownerId = req.sessionIdentity.sub;

        // 1. Verify the user actually owns this file
        const asset = await dbClient.vaultAsset.findFirst({
            where: { id: asset_id, owner_id: ownerId }
        });

        if (!asset) {
            return res.status(404).json({ fault: 'Asset not found or access denied.' });
        }

        // 2. Calculate expiration
        const hours = valid_hours || 24;
        const validUntil = new Date(Date.now() + hours * 60 * 60 * 1000);

        // 3. Mint the ticket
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
