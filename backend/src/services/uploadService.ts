import crypto from 'crypto';
import {
    AbortMultipartUploadCommand,
    CompleteMultipartUploadCommand,
    CreateMultipartUploadCommand,
    DeleteObjectCommand,
    HeadObjectCommand,
    ListPartsCommand,
    NoSuchUpload,
    NotFound,
    PutObjectCommand,
    UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Prisma, UploadReservation } from '@prisma/client';
import dbClient from '../config/db';
import {
    BUCKET_NAME,
    MAX_ACCOUNT_BYTES,
    MAX_ASSETS_PER_ACCOUNT,
    MAX_UPLOAD_BYTES,
    UPLOAD_PART_BYTES,
    UPLOAD_URL_TTL_SECONDS,
} from '../config/env';
import { RequestRefused } from '../utils/faults';
import s3Client, { s3PresignClient } from '../utils/s3';
import { sha256Hex } from '../utils/tokenUtils';

/**
 * reserveUpload signs links for an exact size, the browser sends the encrypted bytes to storage, and
 * confirmUpload checks what arrived and records the file. A reservation counts towards the account's
 * limits for as long as its links could put bytes into storage.
 */

/** Longer than the link itself, so an upload that started just in time can finish. */
const SINGLE_RESERVATION_MS = (UPLOAD_URL_TTL_SECONDS + 5 * 60) * 1000;
/** Renewed by each request for part links. */
const MULTIPART_RESERVATION_MS = 2 * UPLOAD_URL_TTL_SECONDS * 1000;
/** Joining the parts of a very large file takes storage a while. */
const CONFIRMING_MS = 10 * 60 * 1000;

/** AES-GCM adds a 16-byte tag, so even an empty file is 16 bytes once encrypted. */
const MIN_UPLOAD_BYTES = 16;

const partCountFor = (sizeBytes: number): number => Math.ceil(sizeBytes / UPLOAD_PART_BYTES);

const partSizeFor = (sizeBytes: number, partNumber: number): number =>
    partNumber < partCountFor(sizeBytes) ? UPLOAD_PART_BYTES : sizeBytes - (partNumber - 1) * UPLOAD_PART_BYTES;

const fromNow = (millis: number): Date => new Date(Date.now() + millis);

const megabytes = (bytes: number): number => Math.floor(bytes / (1024 * 1024));

export const publicAssetFields = {
    id: true,
    encrypted_filename: true,
    filename_iv: true,
    size_bytes: true,
    crypto_salt: true,
    failed_attempts: true,
    uploaded_at: true,
    burn_after: true,
} as const;

type PublicAsset = Prisma.VaultAssetGetPayload<{ select: typeof publicAssetFields }>;

/** Makes one account's requests take turns, so parallel ones cannot pass a limit together. */
const lockAccount = async (tx: Prisma.TransactionClient, ownerId: string): Promise<void> => {
    const owner = await tx.$queryRaw<unknown[]>`SELECT id FROM "Account" WHERE id = ${ownerId} FOR UPDATE`;
    if (owner.length === 0) {
        throw new RequestRefused(401, 'This account no longer exists.');
    }
};

const checkAccountLimits = async (tx: Prisma.TransactionClient, ownerId: string, sizeBytes: number): Promise<void> => {
    // UNION counts a confirmed file and its reservation once. Plain SQL, because Prisma's _sum is
    // 32-bit.
    const [usage] = await tx.$queryRaw<{ files: number; bytes: number }[]>`
        SELECT count(*)::int AS files, coalesce(sum(size_bytes), 0)::float8 AS bytes FROM (
            SELECT s3_object_key, size_bytes FROM "VaultAsset" WHERE owner_id = ${ownerId}
            UNION
            SELECT storage_key, size_bytes FROM "UploadReservation" WHERE owner_id = ${ownerId}
        ) AS held`;
    if (usage.files >= MAX_ASSETS_PER_ACCOUNT) {
        throw new RequestRefused(409,
            `You can store at most ${MAX_ASSETS_PER_ACCOUNT} files at a time, unfinished uploads included. Delete one, or try again in 30 minutes.`);
    }
    if (usage.bytes + sizeBytes > MAX_ACCOUNT_BYTES) {
        throw new RequestRefused(409,
            `Your account can hold ${megabytes(MAX_ACCOUNT_BYTES)} MB in total, unfinished uploads included. Delete a file, or try again in 30 minutes.`);
    }
};

export type UploadPlan =
    { storageKey: string; /** The file's future id, so the browser can save its key before confirming. */ assetId: string }
    & ({ mode: 'single'; uploadUrl: string } | { mode: 'multipart'; partSize: number; partCount: number });

export const reserveUpload = async (ownerId: string, sizeBytes: number): Promise<UploadPlan> => {
    if (!Number.isInteger(sizeBytes) || sizeBytes < MIN_UPLOAD_BYTES) {
        throw new RequestRefused(400, 'size_bytes must be the size of the encrypted file in bytes.');
    }
    if (sizeBytes > MAX_UPLOAD_BYTES) {
        throw new RequestRefused(413, `File is too large. The limit is ${megabytes(MAX_UPLOAD_BYTES)} MB.`);
    }

    const storageKey = `${Date.now()}-${crypto.randomBytes(16).toString('hex')}.enc`;
    const isMultipart = sizeBytes > UPLOAD_PART_BYTES;
    const { id: assetId } = await dbClient.$transaction(async tx => {
        await lockAccount(tx, ownerId);
        await checkAccountLimits(tx, ownerId, sizeBytes);
        return tx.uploadReservation.create({
            data: {
                owner_id: ownerId,
                storage_key: storageKey,
                size_bytes: sizeBytes,
                expires_at: fromNow(isMultipart ? MULTIPART_RESERVATION_MS : SINGLE_RESERVATION_MS),
            },
        });
    });

    if (isMultipart) {
        const { UploadId } = await s3Client.send(new CreateMultipartUploadCommand({
            Bucket: BUCKET_NAME,
            Key: storageKey,
            ContentType: 'application/octet-stream',
        })).catch(async (fault: unknown) => {
            await dbClient.uploadReservation.deleteMany({ where: { id: assetId } });
            throw fault;
        });
        await dbClient.uploadReservation.update({ where: { id: assetId }, data: { upload_id: UploadId } });
        return { mode: 'multipart', assetId, storageKey, partSize: UPLOAD_PART_BYTES, partCount: partCountFor(sizeBytes) };
    }

    // ContentLength is part of the signature, so storage rejects any other size.
    const uploadUrl = await getSignedUrl(s3PresignClient, new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: storageKey,
        ContentType: 'application/octet-stream',
        ContentLength: sizeBytes,
    }), {
        expiresIn: UPLOAD_URL_TTL_SECONDS,
        signableHeaders: new Set(['content-length', 'content-type', 'host']),
    });
    return { mode: 'single', assetId, uploadUrl, storageKey };
};

const STORAGE_KEY_PATTERN = /^[0-9]+-[0-9a-f]{32}\.enc$/;

const isStorageKey = (value: unknown): value is string =>
    typeof value === 'string' && STORAGE_KEY_PATTERN.test(value);

/** Also keeps the reservation alive for `forMillis`, so the sweeper leaves it alone. */
const holdReservation = async (storageKey: string, ownerId: string, forMillis: number): Promise<UploadReservation | null> => {
    const reservation = await dbClient.uploadReservation.findUnique({ where: { storage_key: storageKey } });
    if (!reservation) {
        return null;
    }
    if (reservation.owner_id !== ownerId) {
        throw new RequestRefused(403, 'This upload belongs to another account.');
    }
    const until = new Date(Math.max(reservation.expires_at.getTime(), Date.now() + forMillis));
    const held = await dbClient.uploadReservation.updateMany({
        where: { id: reservation.id, expires_at: { gt: new Date() } },
        data: { expires_at: until },
    });
    return held.count === 1 ? reservation : null;
};

export const presignParts = async (
    ownerId: string,
    storageKey: unknown,
    partNumbers: unknown
): Promise<Record<number, string>> => {
    const reservation = isStorageKey(storageKey)
        ? await holdReservation(storageKey, ownerId, MULTIPART_RESERVATION_MS)
        : null;
    if (!isStorageKey(storageKey) || !reservation) {
        throw new RequestRefused(400, 'Upload expired or unknown. Please upload again.');
    }
    if (!reservation.upload_id) {
        throw new RequestRefused(400, 'This upload is not a multipart upload.');
    }
    const partCount = partCountFor(reservation.size_bytes);
    const isPartNumber = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= partCount;
    if (!Array.isArray(partNumbers) || partNumbers.length === 0 || partNumbers.length > 100 || !partNumbers.every(isPartNumber)) {
        throw new RequestRefused(400, `part_numbers must be 1 to 100 whole numbers between 1 and ${partCount}.`);
    }

    const urls: Record<number, string> = {};
    for (const partNumber of partNumbers) {
        urls[partNumber] = await getSignedUrl(s3PresignClient, new UploadPartCommand({
            Bucket: BUCKET_NAME,
            Key: storageKey,
            UploadId: reservation.upload_id,
            PartNumber: partNumber,
            ContentLength: partSizeFor(reservation.size_bytes, partNumber),
        }), {
            expiresIn: UPLOAD_URL_TTL_SECONDS,
            signableHeaders: new Set(['content-length', 'host']),
        });
    }
    return urls;
};

const storedSizeOf = async (storageKey: string): Promise<number | null> => {
    try {
        const head = await s3Client.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: storageKey }));
        return head.ContentLength ?? null;
    } catch (fault) {
        if (fault instanceof NotFound) {
            return null;
        }
        throw fault;
    }
};

const cancelParts = async (storageKey: string, uploadId: string): Promise<void> => {
    try {
        await s3Client.send(new AbortMultipartUploadCommand({ Bucket: BUCKET_NAME, Key: storageKey, UploadId: uploadId }));
    } catch (fault) {
        if (!(fault instanceof NoSuchUpload)) {
            throw fault;
        }
    }
};

/** If storage fails, the reservation stays and keeps counting, and the sweeper tries again. */
export const discardReservation = async (reservation: UploadReservation): Promise<void> => {
    if (reservation.upload_id) {
        await cancelParts(reservation.storage_key, reservation.upload_id);
    }
    await s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET_NAME, Key: reservation.storage_key }));
    await dbClient.uploadReservation.deleteMany({ where: { id: reservation.id } });
};

/** The link for a small upload cannot be taken back, so that one counts until its link expires. */
export const cancelUpload = async (ownerId: string, storageKey: unknown): Promise<void> => {
    const reservation = isStorageKey(storageKey)
        ? await dbClient.uploadReservation.findFirst({ where: { storage_key: storageKey, owner_id: ownerId } })
        : null;
    // A confirmation may be joining the parts right now; then the file exists and is left alone.
    if (reservation?.upload_id && (await storedSizeOf(reservation.storage_key)) === null) {
        await cancelParts(reservation.storage_key, reservation.upload_id);
        await dbClient.uploadReservation.deleteMany({ where: { id: reservation.id } });
    }
};

/** The part list comes from storage, not from the client. */
const joinParts = async (storageKey: string, uploadId: string, sizeBytes: number): Promise<boolean> => {
    const upload = { Bucket: BUCKET_NAME, Key: storageKey, UploadId: uploadId };
    const parts: { PartNumber: number; ETag: string | undefined }[] = [];
    let complete = true;
    let marker: string | undefined;
    do {
        const page = await s3Client.send(new ListPartsCommand({ ...upload, PartNumberMarker: marker }));
        for (const part of page.Parts ?? []) {
            const expectedNumber = parts.length + 1;
            if (part.PartNumber !== expectedNumber || part.Size !== partSizeFor(sizeBytes, expectedNumber)) {
                complete = false;
            }
            parts.push({ PartNumber: expectedNumber, ETag: part.ETag });
        }
        marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
    } while (marker && complete);

    if (!complete || parts.length !== partCountFor(sizeBytes)) {
        return false;
    }
    await s3Client.send(new CompleteMultipartUploadCommand({ ...upload, MultipartUpload: { Parts: parts } }));
    return true;
};

export interface SealedFile {
    accessVerifier: string;
    iv: string;
    salt: string;
    encryptedFilename: string;
    filenameIv: string;
}

const findRecorded = async (
    db: Prisma.TransactionClient,
    ownerId: string,
    storageKey: string,
    file: SealedFile
): Promise<PublicAsset | null> => {
    const row = await db.vaultAsset.findUnique({
        where: { s3_object_key: storageKey },
        select: { ...publicAssetFields, owner_id: true, access_verifier_hash: true },
    });
    if (!row) {
        return null;
    }
    const { owner_id, access_verifier_hash, ...asset } = row;
    // Only the very same request gets the file as its answer.
    if (owner_id !== ownerId || access_verifier_hash !== sha256Hex(file.accessVerifier) || asset.burn_after) {
        throw new RequestRefused(400, 'Upload link expired or already used. Please upload again.');
    }
    return asset;
};

const finishedSizeOf = async ({ storage_key, upload_id, size_bytes }: UploadReservation): Promise<number | null> => {
    // An earlier try may have joined the parts and then failed, so look for the object first.
    const stored = await storedSizeOf(storage_key);
    if (stored !== null || !upload_id) {
        return stored;
    }
    try {
        if (!(await joinParts(storage_key, upload_id, size_bytes))) {
            return null;
        }
    } catch (fault) {
        // The same confirmation, sent twice, may have joined them a moment ago.
        if (!(fault instanceof NoSuchUpload)) {
            throw fault;
        }
    }
    return storedSizeOf(storage_key);
};

/** Safe to send again, even at the same time. Never deletes an object that has been recorded. */
export const confirmUpload = async (ownerId: string, storageKey: unknown, file: SealedFile): Promise<PublicAsset> => {
    const expired = new RequestRefused(400, 'Upload link expired or already used. Please upload again.');
    if (!isStorageKey(storageKey)) {
        throw expired;
    }

    const reservation = await holdReservation(storageKey, ownerId, CONFIRMING_MS);
    const recorded = await findRecorded(dbClient, ownerId, storageKey, file);
    if (recorded) {
        return recorded;
    }
    if (!reservation) {
        throw expired;
    }

    // Trust storage, not the client, for whether the file is there and how big it is.
    if ((await finishedSizeOf(reservation)) !== reservation.size_bytes) {
        throw new RequestRefused(400, 'The file did not arrive in storage completely. Please upload again.');
    }

    return dbClient.$transaction(async tx => {
        await lockAccount(tx, ownerId);
        const already = await findRecorded(tx, ownerId, storageKey, file);
        if (already) {
            return already;
        }
        // The limits were checked when the upload was reserved, and it has counted since then.
        const asset = await tx.vaultAsset.create({
            data: {
                id: reservation.id,
                owner_id: ownerId,
                encrypted_filename: file.encryptedFilename,
                filename_iv: file.filenameIv,
                s3_object_key: storageKey,
                size_bytes: reservation.size_bytes,
                crypto_iv: file.iv,
                crypto_salt: file.salt,
                access_verifier_hash: sha256Hex(file.accessVerifier),
            },
            select: publicAssetFields,
        });
        // Links for parts are dead now. A small file's link still works, so its reservation keeps
        // counting.
        if (reservation.upload_id) {
            await tx.uploadReservation.deleteMany({ where: { id: reservation.id } });
        }
        return asset;
    });
};
