import { Request, Response } from 'express';
import dbClient from '../config/db';
import { FILE_LIFETIME_MS, MAX_FAILED_ATTEMPTS } from '../config/env';
import { sessionOf } from '../middleware/authMiddleware';
import { destroyAsset } from '../services/assetService';
import { findLiveTicket, grantDownload, isDownloadable, issueTicket } from '../services/downloadService';
import { cancelUpload, confirmUpload, presignParts, publicAssetFields, reserveUpload } from '../services/uploadService';
import { answerFault, RequestRefused } from '../utils/faults';
import { isHex, isHexBetween, isUuid } from '../utils/validation';

const VERIFIER_HEX_LENGTH = 64;
const IV_HEX_LENGTH = 24;
const SALT_HEX_LENGTH = 32;
const MAX_FILENAME_HEX_LENGTH = 2 * (1024 + 16);
const MIN_FILENAME_HEX_LENGTH = 2 * (1 + 16);

const readVerifier = (value: unknown): string => {
    if (!isHex(value, VERIFIER_HEX_LENGTH)) {
        throw new RequestRefused(400, 'access_verifier must be 64 hex characters.');
    }
    return value.toLowerCase();
};

export const generatePresignedUrl = async (req: Request, res: Response): Promise<void> => {
    try {
        res.status(200).json(await reserveUpload(sessionOf(res).sub, Number(req.query.size_bytes)));
    } catch (fault) {
        answerFault(res, fault, 'The upload could not be started. Please try again.');
    }
};

export const presignUploadParts = async (req: Request, res: Response): Promise<void> => {
    try {
        const { storage_key, part_numbers } = req.body ?? {};
        res.status(200).json({ urls: await presignParts(sessionOf(res).sub, storage_key, part_numbers) });
    } catch (fault) {
        answerFault(res, fault, 'The upload could not go on. Please try again.');
    }
};

export const cancelAssetUpload = async (req: Request, res: Response): Promise<void> => {
    try {
        await cancelUpload(sessionOf(res).sub, req.body?.storage_key);
        res.status(200).json({ status: 'Upload cancelled' });
    } catch (fault) {
        answerFault(res, fault, 'The upload could not be cancelled. It ends by itself.');
    }
};

export const confirmAssetUpload = async (req: Request, res: Response): Promise<void> => {
    try {
        const { access_verifier, iv, salt, storage_key, encrypted_filename, filename_iv } = req.body ?? {};
        const accessVerifier = readVerifier(access_verifier);
        if (!isHex(iv, IV_HEX_LENGTH) || !isHex(salt, SALT_HEX_LENGTH)) {
            throw new RequestRefused(400, 'iv and salt are missing or malformed.');
        }
        if (!isHexBetween(encrypted_filename, MIN_FILENAME_HEX_LENGTH, MAX_FILENAME_HEX_LENGTH)
            || !isHex(filename_iv, IV_HEX_LENGTH)) {
            throw new RequestRefused(400, 'encrypted_filename and filename_iv are missing or malformed.');
        }

        const asset = await confirmUpload(sessionOf(res).sub, storage_key, {
            accessVerifier,
            iv: iv.toLowerCase(),
            salt: salt.toLowerCase(),
            encryptedFilename: encrypted_filename.toLowerCase(),
            filenameIv: filename_iv.toLowerCase(),
        });
        res.status(201).json({ status: 'Asset secured via E2E encryption.', asset });
    } catch (fault) {
        answerFault(res, fault, 'The upload could not be finished. Please try again.');
    }
};

export const listAssets = async (_req: Request, res: Response): Promise<void> => {
    try {
        const assets = await dbClient.vaultAsset.findMany({
            where: {
                owner_id: sessionOf(res).sub,
                burn_after: null,
                failed_attempts: { lt: MAX_FAILED_ATTEMPTS },
                uploaded_at: { gt: new Date(Date.now() - FILE_LIFETIME_MS) },
            },
            orderBy: { uploaded_at: 'desc' },
            select: { ...publicAssetFields, _count: { select: { access_tickets: true } } },
        });
        res.status(200).json({ assets });
    } catch (fault) {
        answerFault(res, fault, 'Your files could not be loaded. Please try again.');
    }
};

const findOwnAsset = async (req: Request, res: Response, notFound: string) => {
    const id: unknown = req.params.id;
    const asset = isUuid(id)
        ? await dbClient.vaultAsset.findFirst({
            where: { id, owner_id: sessionOf(res).sub },
            select: { id: true, s3_object_key: true },
        })
        : null;
    if (!asset) {
        throw new RequestRefused(404, notFound);
    }
    return asset;
};

export const removeAsset = async (req: Request, res: Response): Promise<void> => {
    try {
        const asset = await findOwnAsset(req, res, 'This file is no longer here.');
        if (!(await destroyAsset(asset))) {
            throw new RequestRefused(502, 'Storage is unavailable. Please try again shortly.');
        }
        res.status(200).json({ status: 'File permanently deleted' });
    } catch (fault) {
        answerFault(res, fault, 'The file could not be deleted. Please try again.');
    }
};

export const downloadAsset = async (req: Request, res: Response): Promise<void> => {
    try {
        const asset = await findOwnAsset(req, res, 'It was already downloaded, deleted, or its 24 hours ran out.');
        res.status(200).json(await grantDownload(asset.id, readVerifier(req.body?.access_verifier)));
    } catch (fault) {
        answerFault(res, fault, 'The download could not be started. Please try again.');
    }
};

export const generateAccessTicket = async (req: Request, res: Response): Promise<void> => {
    try {
        const { asset_id, valid_hours = 24 } = req.body ?? {};
        if (!isUuid(asset_id)) {
            throw new RequestRefused(404, 'This file is no longer here.');
        }
        if (typeof valid_hours !== 'number' || !(valid_hours > 0 && valid_hours <= 24)) {
            throw new RequestRefused(400, 'valid_hours must be a number above 0 and up to 24.');
        }

        const ticket = await issueTicket(sessionOf(res).sub, asset_id, valid_hours);
        res.status(201).json({ status: 'Ticket generated', ticket_id: ticket.id, valid_until: ticket.valid_until });
    } catch (fault) {
        answerFault(res, fault, 'The share link could not be created. Please try again.');
    }
};

/** Public: the browser needs the salt to derive the key. A salt is not a secret. */
export const ticketParameters = async (req: Request, res: Response): Promise<void> => {
    try {
        const ticket = await findLiveTicket(req.params.ticketId);
        if (!isDownloadable(ticket.asset)) {
            throw new RequestRefused(410, 'It was already downloaded, or deleted after three wrong passphrases.');
        }
        res.status(200).json({ crypto_salt: ticket.asset.crypto_salt, valid_until: ticket.valid_until });
    } catch (fault) {
        answerFault(res, fault, 'The link could not be checked. Please try again.');
    }
};

export const downloadViaTicket = async (req: Request, res: Response): Promise<void> => {
    try {
        const ticket = await findLiveTicket(req.params.ticketId);
        res.status(200).json(await grantDownload(ticket.asset_id, readVerifier(req.body?.access_verifier)));
    } catch (fault) {
        answerFault(res, fault, 'The download could not be started. Please try again.');
    }
};
