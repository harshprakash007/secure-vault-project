// @ts-nocheck
import { Request, Response } from 'express';
import dbClient from '../config/db';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { AuthenticatedRequest } from '../middleware/authMiddleware';

// --- Request Body Interfaces ---
interface IngestBody {
    pin: string;
    ivs?: string | string[];
    salts?: string | string[];
}

interface DownloadBody {
    pin: string;
}

interface TicketBody {
    asset_id: string;
    recipient_identity?: string;
    valid_hours?: number;
}

export const ingestAsset = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        const files = req.files as Express.Multer.File[];

        if (!files || files.length === 0) {
            return res.status(400).json({ fault: 'No asset payloads provided' });
        }

        const { pin, ivs, salts } = req.body as IngestBody;
        if (!pin || pin.length < 4) {
            return res.status(400).json({ fault: 'A PIN of at least 4 characters is required.' });
        }

        // Multer's array handling means ivs/salts might be strings (if 1 file) or arrays (if multiple)
        const ivArray = Array.isArray(ivs) ? ivs : [ivs];
        const saltArray = Array.isArray(salts) ? salts : [salts];

        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const hashedPin = await bcrypt.hash(pin, 10);
        const ownerId = req.sessionIdentity.sub;
        const ingestedAssets = [];

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const originalFilename = file.originalname;
            const tempPath = file.path;

            const storageKey = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.enc`;
            const finalPath = path.join(__dirname, '../../uploads', storageKey);

            // The file is already encrypted by the browser, simply move it to storage
            // Fix for Docker EXDEV cross-device link errors: copy then unlink
            fs.copyFileSync(tempPath, finalPath);
            fs.unlinkSync(tempPath);

            const newAsset = await dbClient.vaultAsset.create({
                data: {
                    owner_id: ownerId,
                    original_filename: originalFilename,
                    s3_object_key: storageKey,
                    crypto_iv: ivArray[i] as string,
                    crypto_salt: saltArray[i] as string,
                    pin_hash: hashedPin,
                    failed_attempts: 0
                }
            });

            ingestedAssets.push(newAsset);
        }

        res.status(201).json({
            status: `Batch ingestion complete. ${ingestedAssets.length} assets secured via E2E encryption.`,
            assets: ingestedAssets
        });
    } catch (systemFault) {
        console.error(systemFault);
        const files = req.files as Express.Multer.File[];
        if (files) {
            files.forEach(file => {
                if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
            });
        }
        res.status(500).json({ fault: 'Internal vault error during batch ingestion sequence' });
    }
};

export const listAssets = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;
        const assets = await dbClient.vaultAsset.findMany({
            where: { owner_id: ownerId },
            orderBy: { uploaded_at: 'desc' }
        });
        res.status(200).json({ assets });
    } catch (systemFault) {
        res.status(500).json({ fault: 'Failed to retrieve asset index' });
    }
};

export const removeAsset = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        const { id } = req.params;

        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;

        const fileRecord = await dbClient.vaultAsset.findFirst({
            where: { id: id, owner_id: ownerId }
        });

        if (!fileRecord) {
            return res.status(404).json({ fault: 'File not found or you do not have permission to delete it.' });
        }

        const filePath = path.join(__dirname, '../../uploads', fileRecord.s3_object_key);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

        await dbClient.vaultAsset.delete({ where: { id: id } });
        res.status(200).json({ status: 'File permanently deleted' });
    } catch (systemFault) {
        console.error(systemFault);
        res.status(500).json({ fault: 'Internal server error while deleting file' });
    }
};

export const downloadAsset = async (req: Request, res: Response): Promise<void | Response> => {
    try {
        const { id } = req.params;
        const { pin } = req.body as DownloadBody;

        if (!pin) {
            return res.status(400).json({ fault: 'PIN is required to access this file.' });
        }

        const fileRecord = await dbClient.vaultAsset.findUnique({ where: { id: id } });

        if (!fileRecord) {
            return res.status(404).json({ fault: 'File not found. It may have already been downloaded and destroyed.' });
        }

        const EXPIRY_HOURS = 24;
        const hoursSinceUpload = (Date.now() - fileRecord.uploaded_at.getTime()) / (1000 * 60 * 60);

        if (hoursSinceUpload > EXPIRY_HOURS) {
            await dbClient.vaultAsset.delete({ where: { id: id } });
            const filePath = path.join(__dirname, '../../uploads', fileRecord.s3_object_key);
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

            return res.status(410).json({
                fault: 'Security Policy: File exceeded the 24-hour lifespan and has been permanently purged.'
            });
        }

        if (fileRecord.failed_attempts >= 3) {
            return res.status(403).json({ fault: 'Security lockout. File destroyed due to too many failed attempts.' });
        }

        const isPinCorrect = await bcrypt.compare(pin, fileRecord.pin_hash);

        if (!isPinCorrect) {
            const updatedRecord = await dbClient.vaultAsset.update({
                where: { id: id },
                data: { failed_attempts: fileRecord.failed_attempts + 1 }
            });

            if (updatedRecord.failed_attempts >= 3) {
                const filePath = path.join(__dirname, '../../uploads', fileRecord.s3_object_key);
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                await dbClient.vaultAsset.delete({ where: { id: id } });
                return res.status(403).json({ fault: 'Too many incorrect attempts. The file has been permanently destroyed.' });
            }
            return res.status(401).json({ fault: `Incorrect PIN. You have ${3 - updatedRecord.failed_attempts} attempts left.` });
        }

        const filePath = path.join(__dirname, '../../uploads', fileRecord.s3_object_key);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ fault: 'Encrypted payload is missing from the server.' });
        }

        // Set headers so the React frontend can grab the IV and Salt to decrypt it
        res.setHeader('Content-Disposition', `attachment; filename="${fileRecord.original_filename}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Crypto-IV', fileRecord.crypto_iv);
        res.setHeader('X-Crypto-Salt', fileRecord.crypto_salt);
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Crypto-IV, X-Crypto-Salt');

        // Stream the raw encrypted file to the client
        const readStream = fs.createReadStream(filePath);
        readStream.pipe(res);

        readStream.on('end', async () => {
            try {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                await dbClient.vaultAsset.delete({ where: { id: id } });
                console.log(`[Burn-After-Reading] File ${id} successfully downloaded and destroyed.`);
            } catch (cleanupError) {
                console.error('Failed to destroy file after download:', cleanupError);
            }
        });

    } catch (systemFault) {
        console.error('Download stream failed:', systemFault);
        if (!res.headersSent) {
            res.status(500).json({ fault: 'Failed to download the asset.' });
        }
    }
};

export const generateAccessTicket = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        const { asset_id, recipient_identity, valid_hours } = req.body as TicketBody;

        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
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

export const downloadViaTicket = async (req: Request, res: Response): Promise<void | Response> => {
    try {
        const { ticketId } = req.params;
        const { pin } = req.body as DownloadBody;

        if (!pin) {
            return res.status(400).json({ fault: 'PIN is required to access this file.' });
        }

        const ticket = await dbClient.accessTicket.findUnique({
            where: { id: ticketId },
            include: { asset: true }
        });

        if (!ticket) {
            return res.status(404).json({ fault: 'Ticket not found or already destroyed.' });
        }

        if (new Date() > ticket.valid_until) {
            await dbClient.accessTicket.delete({ where: { id: ticketId } });
            return res.status(403).json({ fault: 'This access ticket has expired.' });
        }

        const fileRecord = (ticket as any).asset;

        if (!fileRecord) {
            return res.status(404).json({ fault: 'The underlying file is missing or has been destroyed.' });
        }

        if (fileRecord.failed_attempts >= 3) {
            return res.status(403).json({ fault: 'Security lockout. File destroyed due to too many failed attempts.' });
        }

        const isPinCorrect = await bcrypt.compare(pin, fileRecord.pin_hash);

        if (!isPinCorrect) {
            const updatedRecord = await dbClient.vaultAsset.update({
                where: { id: fileRecord.id },
                data: { failed_attempts: fileRecord.failed_attempts + 1 }
            });

            if (updatedRecord.failed_attempts >= 3) {
                const filePath = path.join(__dirname, '../../uploads', fileRecord.s3_object_key);
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                await dbClient.vaultAsset.delete({ where: { id: fileRecord.id } });
                return res.status(403).json({ fault: 'Too many incorrect attempts. The file has been permanently destroyed.' });
            }

            return res.status(401).json({ fault: `Incorrect PIN. You have ${3 - updatedRecord.failed_attempts} attempts left.` });
        }

        const filePath = path.join(__dirname, '../../uploads', fileRecord.s3_object_key);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ fault: 'Encrypted payload is missing from the server.' });
        }

        // Set headers so the React frontend can grab the IV and Salt to decrypt it
        res.setHeader('Content-Disposition', `attachment; filename="${fileRecord.original_filename}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Crypto-IV', fileRecord.crypto_iv);
        res.setHeader('X-Crypto-Salt', fileRecord.crypto_salt);
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Crypto-IV, X-Crypto-Salt');

        // Stream the raw encrypted file to the client
        const readStream = fs.createReadStream(filePath);
        readStream.pipe(res);

        readStream.on('end', async () => {
            try {
                if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
                await dbClient.vaultAsset.delete({ where: { id: fileRecord.id } });
                console.log(`[Burn-After-Reading] File ${fileRecord.id} downloaded via ticket and destroyed.`);
            } catch (cleanupError) {
                console.error('Failed to destroy file after ticket download:', cleanupError);
            }
        });

    } catch (systemFault) {
        console.error('Ticket download stream failed:', systemFault);
        if (!res.headersSent) {
            res.status(500).json({ fault: 'Failed to download the asset via ticket.' });
        }
    }
};
