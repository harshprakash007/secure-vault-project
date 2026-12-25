import {
    AbortMultipartUploadCommand,
    DeleteObjectCommand,
    ListMultipartUploadsCommand,
    ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import dbClient from '../config/db';
import s3Client from '../utils/s3';
import { BUCKET_NAME, FILE_LIFETIME_MS, MAX_FAILED_ATTEMPTS } from '../config/env';
import { discardReservation } from './uploadService';

interface DestroyableAsset {
    id: string;
    s3_object_key: string;
}

/** The object goes first. If storage fails, the row stays and the sweeper tries again. */
export const destroyAsset = async (asset: DestroyableAsset): Promise<boolean> => {
    try {
        await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: asset.s3_object_key }));
    } catch (storageFault) {
        console.error(`[Destroy] Could not delete object for asset ${asset.id}:`, storageFault);
        return false;
    }
    await dbClient.vaultAsset.deleteMany({ where: { id: asset.id } });
    return true;
};

export const sweepExpiredAssets = async (): Promise<number> => {
    const now = new Date();
    const dueAssets = await dbClient.vaultAsset.findMany({
        where: {
            OR: [
                { burn_after: { lte: now } },
                { uploaded_at: { lte: new Date(now.getTime() - FILE_LIFETIME_MS) } },
                { failed_attempts: { gte: MAX_FAILED_ATTEMPTS } },
            ],
        },
        select: { id: true, s3_object_key: true },
    });

    let destroyed = 0;
    for (const asset of dueAssets) {
        if (await destroyAsset(asset)) {
            destroyed++;
        }
    }

    await dbClient.accessTicket.deleteMany({ where: { valid_until: { lte: now } } });
    await dbClient.authChallenge.deleteMany({ where: { expires_at: { lte: now } } });
    return destroyed;
};

const isReserved = async (storageKey: string): Promise<boolean> =>
    (await dbClient.uploadReservation.count({ where: { storage_key: storageKey } })) > 0;

const isRecorded = async (storageKey: string): Promise<boolean> =>
    (await dbClient.vaultAsset.count({ where: { s3_object_key: storageKey } })) > 0;

/** A failure is left for the next sweep, so it cannot block the others. */
const attempt = async (what: string, work: () => Promise<unknown>): Promise<boolean> => {
    try {
        await work();
        return true;
    } catch (storageFault) {
        console.error(`[Sweeper] Could not ${what}:`, storageFault);
        return false;
    }
};

/** The margin allows for servers whose clocks differ a little. */
export const sweepReservations = async (marginMs = 60 * 1000): Promise<number> => {
    const expired = await dbClient.uploadReservation.findMany({
        where: { expires_at: { lte: new Date(Date.now() - marginMs) } },
    });
    let removed = 0;
    for (const reservation of expired) {
        if (await isRecorded(reservation.storage_key)) {
            await dbClient.uploadReservation.deleteMany({ where: { id: reservation.id } });
        } else if (await attempt(`remove the upload ${reservation.storage_key}`, () => discardReservation(reservation))) {
            removed++;
        }
    }
    return removed;
};

/** Removes stored objects that neither a file nor a reservation points to. */
export const sweepOrphanObjects = async (minAgeMs = 60 * 60 * 1000): Promise<number> => {
    let removed = 0;
    const cutoff = Date.now() - minAgeMs;

    let continuationToken: string | undefined;
    do {
        const page = await s3Client.send(new ListObjectsV2Command({
            Bucket: BUCKET_NAME,
            ContinuationToken: continuationToken,
        }));
        for (const object of page.Contents ?? []) {
            const key = object.Key;
            if (!key || !object.LastModified || object.LastModified.getTime() > cutoff) {
                continue;
            }
            // Reservation first, then file: confirming replaces one with the other in a single step,
            // so the other order could miss both.
            if ((await isReserved(key)) || (await isRecorded(key))) {
                continue;
            }
            const deleted = await attempt(`delete ${key}`, () =>
                s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: key })));
            removed += deleted ? 1 : 0;
        }
        continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (continuationToken);

    let keyMarker: string | undefined;
    let uploadIdMarker: string | undefined;
    do {
        const page = await s3Client.send(new ListMultipartUploadsCommand({
            Bucket: BUCKET_NAME, KeyMarker: keyMarker, UploadIdMarker: uploadIdMarker,
        }));
        for (const { Key: key, UploadId: uploadId, Initiated: started } of page.Uploads ?? []) {
            if (!key || !uploadId || !started || started.getTime() > cutoff || (await isReserved(key))) {
                continue;
            }
            const cancelled = await attempt(`cancel the upload of ${key}`, () =>
                s3Client.send(new AbortMultipartUploadCommand({ Bucket: BUCKET_NAME, Key: key, UploadId: uploadId })));
            removed += cancelled ? 1 : 0;
        }
        keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
        uploadIdMarker = page.IsTruncated ? page.NextUploadIdMarker : undefined;
    } while (keyMarker);

    return removed;
};

export const startSweeper = (intervalMs = 60 * 1000): (() => void) => {
    let runs = 0;
    let running = false;

    const tick = async () => {
        if (running) {
            return;
        }
        running = true;
        try {
            const destroyed = await sweepExpiredAssets();
            if (destroyed > 0) {
                console.log(`[Sweeper] Destroyed ${destroyed} file(s) that were due.`);
            }
            const abandoned = await sweepReservations();
            if (abandoned > 0) {
                console.log(`[Sweeper] Removed ${abandoned} unfinished upload(s).`);
            }
            if (runs % 10 === 0) {
                const removed = await sweepOrphanObjects();
                if (removed > 0) {
                    console.log(`[Sweeper] Removed ${removed} stray object(s).`);
                }
            }
            runs++;
        } catch (sweepFault) {
            console.error('[Sweeper] Run failed:', sweepFault);
        } finally {
            running = false;
        }
    };

    void tick();
    const timer = setInterval(tick, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
};
