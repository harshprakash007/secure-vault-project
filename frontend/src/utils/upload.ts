// Large files are encrypted and sent in parts, so the browser never holds a whole one in memory.

import axios, { type AxiosError } from 'axios';
import networkClient, { VaultAsset } from '../api/axios';
import { encryptFileName, generateLinkKey, startFileEncryption } from './crypto';
import { forgetLinkKey, rememberLinkKey } from './linkKeys';

const CHUNKS_PER_PART = 8;

interface UploadTicket {
    mode: 'single' | 'multipart';
    storageKey: string;
    assetId: string;
    uploadUrl?: string;
    partCount?: number;
}

const MAX_TRIES = 4;

/** A 4xx answer: repeating the request changes nothing. */
const isRefusal = (fault: unknown): boolean => {
    const status = (fault as AxiosError).response?.status;
    return status !== undefined && status < 500;
};

export const withRetries = async <T>(work: () => Promise<T>, waitMillis = 1000, signal?: AbortSignal): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
        try {
            return await work();
        } catch (fault) {
            if (isRefusal(fault) || signal?.aborted || attempt >= MAX_TRIES) {
                throw fault;
            }
            await new Promise<void>(resolve => {
                const timer = setTimeout(resolve, waitMillis * 2 ** (attempt - 1));
                signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
            });
        }
    }
};

export interface UploadResult {
    asset: VaultAsset;
    /** False if this browser could not store the file's key, which is lost when the page closes. */
    isKeySaved: boolean;
}

export interface UploadOptions {
    onProgress?: (fraction: number) => void;
    /** Has no effect once every byte has arrived. */
    signal?: AbortSignal;
    waitMillis?: number;
}

export const encryptAndUpload = async (
    file: File,
    passphrase: string,
    { onProgress, signal, waitMillis }: UploadOptions = {}
): Promise<UploadResult> => {
    const linkKey = generateLinkKey();
    const encryption = await startFileEncryption(file, passphrase, linkKey);
    const { encryptedNameHex, nameIvHex } = await encryptFileName(file.name, linkKey);

    const { data: ticket } = await networkClient.get<UploadTicket>('/assets/presigned-url', {
        params: { size_bytes: encryption.encryptedSize },
        signal,
    });

    let sentBefore = 0;
    const sendChunks = async (from: number, to: number, urlFor: () => Promise<string>): Promise<void> => {
        const chunks: ArrayBuffer[] = [];
        for (let i = from; i < to; i++) {
            chunks.push(await encryption.encryptChunk(i));
        }
        const body = new Blob(chunks, { type: 'application/octet-stream' });
        // Sending the same bytes twice is harmless: storage keeps the last copy.
        await withRetries(async () => axios.put(await urlFor(), body, {
            headers: { 'Content-Type': 'application/octet-stream' },
            onUploadProgress: ({ loaded }) => onProgress?.(Math.min(1, (sentBefore + loaded) / encryption.encryptedSize)),
            signal,
        }), waitMillis, signal);
        sentBefore += body.size;
    };

    try {
        if (ticket.mode === 'multipart') {
            for (let part = 1; part <= (ticket.partCount as number); part++) {
                const firstChunk = (part - 1) * CHUNKS_PER_PART;
                await sendChunks(firstChunk, Math.min(firstChunk + CHUNKS_PER_PART, encryption.chunkCount), async () => {
                    const links = await networkClient.post<{ urls: Record<number, string> }>('/assets/upload-parts', {
                        storage_key: ticket.storageKey,
                        part_numbers: [part],
                    }, { signal });
                    return links.data.urls[part];
                });
            }
        } else {
            await sendChunks(0, encryption.chunkCount, async () => ticket.uploadUrl as string);
        }
    } catch (fault) {
        // Gives the reserved space back. If this fails, the server does it later.
        await networkClient.post('/assets/cancel-upload', { storage_key: ticket.storageKey }).catch(() => undefined);
        throw fault;
    }

    // Before confirming: if the answer is lost, the file may exist, and without its key nobody could
    // open it.
    const isKeySaved = rememberLinkKey(ticket.assetId, linkKey);
    try {
        const confirmed = await withRetries(() => networkClient.post<{ asset: VaultAsset }>('/assets/confirm-upload', {
            access_verifier: encryption.verifierHex,
            iv: encryption.ivHex,
            salt: encryption.saltHex,
            encrypted_filename: encryptedNameHex,
            filename_iv: nameIvHex,
            storage_key: ticket.storageKey,
        }), waitMillis);
        return { asset: confirmed.data.asset, isKeySaved };
    } catch (fault) {
        if (isRefusal(fault)) forgetLinkKey(ticket.assetId);
        throw fault;
    }
};
