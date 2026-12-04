// src/utils/upload.ts
//
// Sends one file to storage, encrypted. Small files go up in a single request.
// Large files go up in parts: eight encrypted chunks at a time are encrypted,
// sent and then dropped, so the browser never holds the whole file in memory.

import networkClient, { VaultAsset } from '../api/axios';
import { encryptFileName, generateLinkKey, startFileEncryption } from './crypto';

const CHUNKS_PER_PART = 8;

interface UploadTicket {
    mode: 'single' | 'multipart';
    storageKey: string;
    uploadUrl?: string;
    partCount?: number;
}

const putToStorage = async (url: string, body: Blob, contentType?: string): Promise<void> => {
    const response = await fetch(url, {
        method: 'PUT',
        body,
        headers: contentType ? { 'Content-Type': contentType } : undefined,
    });
    if (!response.ok) {
        throw new Error(`Storage rejected the upload (${response.status})`);
    }
};

export interface UploadResult {
    asset: VaultAsset;
    /** The file's random key. Never sent to the server; the caller must keep it. */
    linkKey: string;
}

export const encryptAndUpload = async (
    file: File,
    passphrase: string,
    onProgress?: (fraction: number) => void
): Promise<UploadResult> => {
    const linkKey = generateLinkKey();
    const encryption = await startFileEncryption(file, passphrase, linkKey);
    const { encryptedNameHex, nameIvHex } = await encryptFileName(file.name, linkKey);

    // The upload is issued for exactly this many bytes.
    const ticketResponse = await networkClient.get<UploadTicket>('/assets/presigned-url', {
        params: { size_bytes: encryption.encryptedSize },
    });
    const ticket = ticketResponse.data;

    const encryptChunks = async (from: number, to: number): Promise<Blob> => {
        const chunks: ArrayBuffer[] = [];
        for (let i = from; i < to; i++) {
            chunks.push(await encryption.encryptChunk(i));
        }
        return new Blob(chunks, { type: 'application/octet-stream' });
    };

    if (ticket.mode === 'multipart') {
        const partCount = ticket.partCount as number;
        for (let part = 1; part <= partCount; part++) {
            const links = await networkClient.post<{ urls: Record<number, string> }>('/assets/upload-parts', {
                storage_key: ticket.storageKey,
                part_numbers: [part],
            });
            const firstChunk = (part - 1) * CHUNKS_PER_PART;
            const body = await encryptChunks(firstChunk, Math.min(firstChunk + CHUNKS_PER_PART, encryption.chunkCount));
            await putToStorage(links.data.urls[part], body);
            onProgress?.(part / partCount);
        }
    } else {
        await putToStorage(ticket.uploadUrl as string, await encryptChunks(0, encryption.chunkCount), 'application/octet-stream');
        onProgress?.(1);
    }

    const confirmed = await networkClient.post<{ asset: VaultAsset }>('/assets/confirm-upload', {
        access_verifier: encryption.verifierHex,
        iv: encryption.ivHex,
        salt: encryption.saltHex,
        encrypted_filename: encryptedNameHex,
        filename_iv: nameIvHex,
        storage_key: ticket.storageKey,
    });
    return { asset: confirmed.data.asset, linkKey };
};
