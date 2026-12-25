import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { VaultAsset } from '@prisma/client';
import dbClient from '../config/db';
import {
    BUCKET_NAME,
    FILE_LIFETIME_MS,
    MAX_FAILED_ATTEMPTS,
    MAX_TICKETS_PER_ASSET,
    burnDelayFor,
} from '../config/env';
import { RequestRefused } from '../utils/faults';
import { s3PresignClient } from '../utils/s3';
import { constantTimeEqualHex, sha256Hex } from '../utils/tokenUtils';
import { isUuid } from '../utils/validation';
import { destroyAsset } from './assetService';

/**
 * The browser derives an encryption key, which it keeps, and an access verifier, which it sends. The
 * server stores only SHA-256(verifier), which reveals nothing about the key.
 */

type Outcome =
    | { kind: 'missing' }
    | { kind: 'alreadyDownloaded' }
    | { kind: 'expired' | 'locked'; asset: VaultAsset }
    | { kind: 'wrong'; attemptsLeft: number; asset: VaultAsset }
    | { kind: 'granted'; asset: VaultAsset };

/** Runs while the file's row is locked, so parallel requests get no extra guesses or downloads. */
const decide = (assetId: string, verifierHash: string): Promise<Outcome> =>
    dbClient.$transaction(async (tx): Promise<Outcome> => {
        const [asset] = await tx.$queryRaw<VaultAsset[]>`SELECT * FROM "VaultAsset" WHERE id = ${assetId} FOR UPDATE`;
        if (!asset) {
            return { kind: 'missing' };
        }
        if (Date.now() - asset.uploaded_at.getTime() > FILE_LIFETIME_MS) {
            return { kind: 'expired', asset };
        }
        if (asset.burn_after) {
            return { kind: 'alreadyDownloaded' };
        }
        if (asset.failed_attempts >= MAX_FAILED_ATTEMPTS) {
            return { kind: 'locked', asset };
        }

        if (!constantTimeEqualHex(verifierHash, asset.access_verifier_hash)) {
            const failed_attempts = asset.failed_attempts + 1;
            await tx.vaultAsset.update({ where: { id: asset.id }, data: { failed_attempts } });
            return { kind: 'wrong', attemptsLeft: MAX_FAILED_ATTEMPTS - failed_attempts, asset };
        }

        const burnAfter = new Date(Date.now() + burnDelayFor(asset.size_bytes));
        await tx.vaultAsset.update({ where: { id: asset.id }, data: { burn_after: burnAfter } });
        return { kind: 'granted', asset };
    });

export interface DownloadGrant {
    downloadUrl: string;
    crypto_iv: string;
    crypto_salt: string;
    encrypted_filename: string;
    filename_iv: string;
    size_bytes: number;
    /** Not a time of day, because the browser's clock may be wrong. */
    seconds_left: number;
}

export const grantDownload = async (assetId: string, verifier: string): Promise<DownloadGrant> => {
    const outcome = await decide(assetId, sha256Hex(verifier));
    switch (outcome.kind) {
        case 'missing':
            throw new RequestRefused(404, 'It was already downloaded, deleted, or its 24 hours ran out.');
        case 'alreadyDownloaded':
            throw new RequestRefused(410, 'It was already downloaded. A file can be downloaded once.');
        case 'expired':
            await destroyAsset(outcome.asset);
            throw new RequestRefused(410, 'Its 24 hours ran out, so it was deleted.');
        case 'locked':
            await destroyAsset(outcome.asset);
            throw new RequestRefused(403, 'It was deleted after three wrong passphrases.');
        case 'wrong':
            if (outcome.attemptsLeft <= 0) {
                await destroyAsset(outcome.asset);
                throw new RequestRefused(403, 'Wrong passphrase. That was the third wrong try, so the file has been deleted.');
            }
            throw new RequestRefused(401,
                `Wrong passphrase. ${outcome.attemptsLeft} ${outcome.attemptsLeft === 1 ? 'try' : 'tries'} left.`);
        case 'granted':
            break;
    }

    const { asset } = outcome;
    const secondsLeft = Math.floor(burnDelayFor(asset.size_bytes) / 1000);
    const downloadUrl = await getSignedUrl(s3PresignClient, new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: asset.s3_object_key,
        ResponseContentDisposition: 'attachment',
        ResponseContentType: 'application/octet-stream',
    }), { expiresIn: secondsLeft });

    return {
        downloadUrl,
        crypto_iv: asset.crypto_iv,
        crypto_salt: asset.crypto_salt,
        encrypted_filename: asset.encrypted_filename,
        filename_iv: asset.filename_iv,
        size_bytes: asset.size_bytes,
        seconds_left: secondsLeft,
    };
};

/** Asking again for the same lifetime returns the same ticket. */
export const issueTicket = (ownerId: string, assetId: string, hours: number) =>
    dbClient.$transaction(async tx => {
        // The lock keeps parallel requests from passing the ticket limit together.
        const [asset] = await tx.$queryRaw<VaultAsset[]>`
            SELECT * FROM "VaultAsset" WHERE id = ${assetId} AND owner_id = ${ownerId} FOR UPDATE`;
        const fileExpiry = asset ? asset.uploaded_at.getTime() + FILE_LIFETIME_MS : 0;
        if (!asset || asset.burn_after || asset.failed_attempts >= MAX_FAILED_ATTEMPTS || fileExpiry <= Date.now()) {
            throw new RequestRefused(404, 'This file is no longer here.');
        }
        const validUntil = new Date(Math.min(Date.now() + hours * 60 * 60 * 1000, fileExpiry));
        const same = await tx.accessTicket.findFirst({ where: { asset_id: asset.id, valid_until: validUntil } });
        if (same) {
            return same;
        }
        if (await tx.accessTicket.count({ where: { asset_id: asset.id } }) >= MAX_TICKETS_PER_ASSET) {
            throw new RequestRefused(409, `A file can have at most ${MAX_TICKETS_PER_ASSET} share links.`);
        }
        return tx.accessTicket.create({
            data: { asset_id: asset.id, valid_until: validUntil },
        });
    });

export const findLiveTicket = async (ticketId: unknown) => {
    const ticket = isUuid(ticketId)
        ? await dbClient.accessTicket.findUnique({
            where: { id: ticketId },
            select: {
                asset_id: true,
                valid_until: true,
                asset: { select: { crypto_salt: true, burn_after: true, failed_attempts: true } },
            },
        })
        : null;
    if (!ticket || new Date() > ticket.valid_until) {
        throw new RequestRefused(404, 'It was already downloaded, deleted, or its 24 hours ran out.');
    }
    return ticket;
};

export const isDownloadable = (asset: { burn_after: Date | null; failed_attempts: number }): boolean =>
    asset.burn_after === null && asset.failed_attempts < MAX_FAILED_ATTEMPTS;
