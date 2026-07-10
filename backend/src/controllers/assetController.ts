import { Request, Response } from 'express';
import dbClient from '../config/db';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import bcrypt from 'bcryptjs'; // Updated to match your tokenUtils import

// Import our custom middleware interface so req.sessionIdentity is typed!
import { AuthenticatedRequest } from '../middleware/authMiddleware';

const ENCRYPTION_KEY = process.env.VAULT_MASTER_KEY as string;
const ALGORITHM = 'aes-256-cbc';

// --- Request Body Interfaces ---
interface IngestBody {
    pin: string;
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
        // Express.Multer.File[] handles array uploads
        const files = req.files as Express.Multer.File[];

        if (!files || files.length === 0) {
            return res.status(400).json({ fault: 'No asset payloads provided' });
        }

        const { pin } = req.body as IngestBody;
        if (!pin || pin.length < 4) {
            return res.status(400).json({ fault: 'A PIN of at least 4 characters is required.' });
        }

        const hashedPin = await bcrypt.hash(pin, 10);

        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;
        const ingestedAssets = [];

        for (const file of files) {
            const originalFilename = file.originalname;
            const tempPath = file.path;

            const storageKey = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.enc`;
            const finalPath = path.join(__dirname, '../../uploads', storageKey);
            const iv = crypto.randomBytes(16);

            const readStream = fs.createReadStream(tempPath);
            const cipher = crypto.createCipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY, 'utf-8'), iv);
            const writeStream = fs.createWriteStream(finalPath);

            await pipeline(readStream, cipher, writeStream);
            fs.unlinkSync(tempPath);

            const newAsset = await dbClient.vaultAsset.create({
                data: {
                    owner_id: ownerId,
                    original_filename: originalFilename,
                    s3_object_key: storageKey,
                    crypto_iv: iv.toString('hex'),
                                                              pin_hash: hashedPin,
                                                              failed_attempts: 0
                }
            });

            ingestedAssets.push(newAsset);
        }

        res.status(201).json({
            status: `Batch ingestion complete. ${ingestedAssets.length} assets secured.`,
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
        res.status(500).json({ fault: 'Internal vault error during batch encryption sequence' });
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
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }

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

        res.setHeader('Content-Disposition', `attachment; filename="${fileRecord.original_filename}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

        const readStream = fs.createReadStream(filePath);
        const decipher = crypto.createDecipheriv(
            ALGORITHM,
            Buffer.from(ENCRYPTION_KEY, 'utf-8'),
                                                 Buffer.from(fileRecord.crypto_iv, 'hex')
        );

        // 1. Stream the file to the user completely
        await pipeline(readStream, decipher, res);

        // 2. THE BURN-AFTER-READING TRIGGER
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            await dbClient.vaultAsset.delete({ where: { id: id } });
            console.log(`[Burn-After-Reading] File ${id} successfully downloaded directly and destroyed.`);
        } catch (cleanupError) {
            console.error('Failed to destroy file after download:', cleanupError);
        }

    } catch (systemFault) {
        console.error('Decryption stream failed:', systemFault);
        if (!res.headersSent) {
            res.status(500).json({ fault: 'Failed to decrypt and download the asset.' });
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

        const fileRecord = ticket.asset;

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

        res.setHeader('Content-Disposition', `attachment; filename="${fileRecord.original_filename}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

        const readStream = fs.createReadStream(filePath);
        const decipher = crypto.createDecipheriv(
            ALGORITHM,
            Buffer.from(ENCRYPTION_KEY, 'utf-8'),
                                                 Buffer.from(fileRecord.crypto_iv, 'hex')
        );

        // 1. Stream the file to the user completely
        await pipeline(readStream, decipher, res);

        // 2. THE BURN-AFTER-READING TRIGGER
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            await dbClient.vaultAsset.delete({ where: { id: fileRecord.id } });
            console.log(`[Burn-After-Reading] File ${fileRecord.id} downloaded via ticket and destroyed.`);
        } catch (cleanupError) {
            console.error('Failed to destroy file after download:', cleanupError);
        }

    } catch (systemFault) {
        console.error('Ticket decryption stream failed:', systemFault);
        if (!res.headersSent) {
            res.status(500).json({ fault: 'Failed to decrypt and download the asset via ticket.' });
        }
    }
};
