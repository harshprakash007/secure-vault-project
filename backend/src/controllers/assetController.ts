import { Request, Response } from 'express';
import dbClient from '../config/db';
import crypto from 'crypto';
import argon2 from 'argon2';
import { Prisma } from '@prisma/client';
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

import { PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import s3Client from '../utils/s3';

// ... other imports stay the same (we'll assume the top part is fine for now)

export const generatePresignedUrl = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const storageKey = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.enc`;
        const bucketName = process.env.S3_BUCKET_NAME || 'vault-assets';

        const command = new PutObjectCommand({
            Bucket: bucketName,
            Key: storageKey,
            ContentType: 'application/octet-stream'
        });

        // Presigned URL expires in 15 minutes
        let uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 900 });
        if (process.env.RUNTIME_ENV !== 'production') {
            uploadUrl = uploadUrl.replace('http://minio:9000', 'http://localhost:9000');
        }

        res.status(200).json({ uploadUrl, storageKey });
    } catch (systemFault) {
        console.error('Presigned URL error:', systemFault);
        res.status(500).json({ fault: 'Failed to generate upload link' });
    }
};

export const confirmUpload = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;
        const { pin, iv, salt, original_filename, storage_key, size_bytes } = req.body;

        if (!pin || pin.length < 4) {
            return res.status(400).json({ fault: 'A PIN of at least 4 characters is required.' });
        }

        const hashedPin = await argon2.hash(pin);

        const newAsset = await dbClient.vaultAsset.create({
            data: {
                owner_id: ownerId,
                original_filename: original_filename,
                s3_object_key: storage_key,
                crypto_iv: iv,
                crypto_salt: salt,
                pin_hash: hashedPin,
                failed_attempts: 0,
            }
        });

        res.status(201).json({ status: 'Asset secured via E2E encryption.', asset: { ...newAsset, size_bytes } });
    } catch (systemFault) {
        console.error('Confirm upload error:', systemFault);
        res.status(500).json({ fault: 'Failed to finalize asset registration' });
    }
};

export const listAssets = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;
        const rawAssets = await dbClient.vaultAsset.findMany({
            where: { owner_id: ownerId },
            orderBy: { uploaded_at: 'desc' },
            include: { _count: { select: { access_tickets: true } } }
        });

        const assets = rawAssets.map(asset => {
            return { ...asset };
        });
        res.status(200).json({ assets });
    } catch (systemFault) {
        res.status(500).json({ fault: 'Failed to retrieve asset index' });
    }
};

export const removeAsset = async (req: AuthenticatedRequest, res: Response): Promise<void | Response> => {
    try {
        const id = req.params.id as string;

        if (!req.sessionIdentity || !req.sessionIdentity.sub) {
            return res.status(401).json({ fault: 'Unauthorized context' });
        }

        const ownerId = req.sessionIdentity.sub;

        const fileRecord = await dbClient.vaultAsset.findFirst({
            where: { id, owner_id: ownerId }
        });

        if (!fileRecord) {
            return res.status(404).json({ fault: 'File not found or you do not have permission to delete it.' });
        }

        // Delete from S3
        const bucketName = process.env.S3_BUCKET_NAME || 'vault-assets';
        const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
        await s3Client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: fileRecord.s3_object_key })).catch(console.error);

        await dbClient.vaultAsset.delete({ where: { id } });
        res.status(200).json({ status: 'File permanently deleted' });
    } catch (systemFault) {
        console.error(systemFault);
        res.status(500).json({ fault: 'Internal server error while deleting file' });
    }
};

export const downloadAsset = async (req: Request, res: Response): Promise<void | Response> => {
    try {
        const id = req.params.id as string;
        const { pin } = req.body as DownloadBody;

        if (!pin) {
            return res.status(400).json({ fault: 'PIN is required to access this file.' });
        }

        const fileRecord = await dbClient.vaultAsset.findUnique({ where: { id } });

        if (!fileRecord) {
            return res.status(404).json({ fault: 'File not found. It may have already been downloaded and destroyed.' });
        }

        const EXPIRY_HOURS = 24;
        const hoursSinceUpload = (Date.now() - fileRecord.uploaded_at.getTime()) / (1000 * 60 * 60);

        if (hoursSinceUpload > EXPIRY_HOURS) {
            // Delete from S3
            const expBucket = process.env.S3_BUCKET_NAME || 'vault-assets';
            const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
            await s3Client.send(new DeleteObjectCommand({ Bucket: expBucket, Key: fileRecord.s3_object_key })).catch(console.error);
            await dbClient.vaultAsset.delete({ where: { id } });

            return res.status(410).json({
                fault: 'Security Policy: File exceeded the 24-hour lifespan and has been permanently purged.'
            });
        }

        if (fileRecord.failed_attempts >= 3) {
            return res.status(403).json({ fault: 'Security lockout. File destroyed due to too many failed attempts.' });
        }

        const isPinCorrect = await argon2.verify(fileRecord.pin_hash, pin);

        if (!isPinCorrect) {
            const updatedRecord = await dbClient.vaultAsset.update({
                where: { id },
                data: { failed_attempts: fileRecord.failed_attempts + 1 }
            });

            if (updatedRecord.failed_attempts >= 3) {
                // Delete from S3
                const lockBucket = process.env.S3_BUCKET_NAME || 'vault-assets';
                const { DeleteObjectCommand: DelCmd } = require('@aws-sdk/client-s3');
                await s3Client.send(new DelCmd({ Bucket: lockBucket, Key: fileRecord.s3_object_key })).catch(console.error);
                await dbClient.vaultAsset.delete({ where: { id } });
                return res.status(403).json({ fault: 'Too many incorrect attempts. The file has been permanently destroyed.' });
            }
            return res.status(401).json({ fault: `Incorrect PIN. You have ${3 - updatedRecord.failed_attempts} attempts left.` });
        }

        // Generate Presigned Download URL from S3
        const bucketName = process.env.S3_BUCKET_NAME || 'vault-assets';
        const command = new GetObjectCommand({
            Bucket: bucketName,
            Key: fileRecord.s3_object_key,
            ResponseContentDisposition: `attachment; filename="${fileRecord.original_filename}"`,
        });

        // URL expires in 15 minutes
        let downloadUrl = await getSignedUrl(s3Client, command, { expiresIn: 900 });
        if (process.env.RUNTIME_ENV !== 'production') {
            downloadUrl = downloadUrl.replace('http://minio:9000', 'http://localhost:9000');
        }

        // Since this is burn-after-reading, we'll queue it for deletion in 5 minutes
        // (to give the client time to download it)
        setTimeout(async () => {
            try {
                // Delete from S3
                const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
                await s3Client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: fileRecord.s3_object_key }));
                // Delete from DB
                await dbClient.vaultAsset.delete({ where: { id } }).catch(() => {});
                console.log(`[Burn-After-Reading] File ${id} destroyed from S3.`);
            } catch (err) {
                console.error('Failed to destroy file from S3:', err);
            }
        }, 5 * 60 * 1000);

        res.status(200).json({
            downloadUrl,
            crypto_iv: fileRecord.crypto_iv,
            crypto_salt: fileRecord.crypto_salt,
            original_filename: fileRecord.original_filename
        });

    } catch (systemFault) {
        console.error('Download presign failed:', systemFault);
        res.status(500).json({ fault: 'Failed to generate download link.' });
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
        const ticketId = req.params.ticketId as string;
        const { pin } = req.body as DownloadBody;

        if (!pin) {
            return res.status(400).json({ fault: 'PIN is required to access this file.' });
        }

        const ticket = await dbClient.accessTicket.findUnique({
            where: { id: ticketId },
            include: { asset: true }
        }) as (Prisma.AccessTicketGetPayload<{ include: { asset: true } }>) | null;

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

        const isPinCorrect = await argon2.verify(fileRecord.pin_hash, pin);

        if (!isPinCorrect) {
            const updatedRecord = await dbClient.vaultAsset.update({
                where: { id: fileRecord.id },
                data: { failed_attempts: fileRecord.failed_attempts + 1 }
            });

            if (updatedRecord.failed_attempts >= 3) {
                // Delete from S3
                const bucketName = process.env.S3_BUCKET_NAME || 'vault-assets';
                const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
                await s3Client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: fileRecord.s3_object_key })).catch(console.error);

                await dbClient.vaultAsset.delete({ where: { id: fileRecord.id } });
                return res.status(403).json({ fault: 'Too many incorrect attempts. The file has been permanently destroyed.' });
            }

            return res.status(401).json({ fault: `Incorrect PIN. You have ${3 - updatedRecord.failed_attempts} attempts left.` });
        }

        // Generate Presigned Download URL from S3
        const bucketName = process.env.S3_BUCKET_NAME || 'vault-assets';
        const command = new GetObjectCommand({
            Bucket: bucketName,
            Key: fileRecord.s3_object_key,
            ResponseContentDisposition: `attachment; filename="${fileRecord.original_filename}"`,
        });

        const rawUrl = await getSignedUrl(s3Client, command, { expiresIn: 900 });
        const downloadUrl = rawUrl.replace('http://minio:9000', 'http://localhost:9000');

        setTimeout(async () => {
            try {
                const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
                await s3Client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: fileRecord.s3_object_key }));
                await dbClient.vaultAsset.delete({ where: { id: fileRecord.id } }).catch(() => {});
                console.log(`[Burn-After-Reading] File ${fileRecord.id} downloaded via ticket and destroyed from S3.`);
            } catch (err) {
                console.error('Failed to destroy file from S3:', err);
            }
        }, 5 * 60 * 1000);

        res.status(200).json({
            downloadUrl,
            crypto_iv: fileRecord.crypto_iv,
            crypto_salt: fileRecord.crypto_salt,
            original_filename: fileRecord.original_filename
        });

    } catch (systemFault) {
        console.error('Ticket download stream failed:', systemFault);
        if (!res.headersSent) {
            res.status(500).json({ fault: 'Failed to download the asset via ticket.' });
        }
    }
};
