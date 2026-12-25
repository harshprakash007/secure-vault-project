// The server grants each file once. If the connection drops, the same link is continued from the byte
// where it stopped, and the page keeps the grant until the file is saved.

import { decryptFile, decryptFileName } from './crypto';

export interface DownloadGrant {
    downloadUrl: string;
    ivHex: string;
    encryptedNameHex: string;
    nameIvHex: string;
    key: CryptoKey;
    linkKey: string;
    /** On the page's own timer, because the computer's clock may be wrong. */
    validUntil: number;
    received: Blob[];
}

export interface GrantResponse {
    downloadUrl: string;
    crypto_iv: string;
    encrypted_filename: string;
    filename_iv: string;
    seconds_left: number;
}

export const toGrant = (answer: GrantResponse, key: CryptoKey, linkKey: string): DownloadGrant => ({
    downloadUrl: answer.downloadUrl,
    ivHex: answer.crypto_iv,
    encryptedNameHex: answer.encrypted_filename,
    nameIvHex: answer.filename_iv,
    key,
    linkKey,
    validUntil: performance.now() + answer.seconds_left * 1000,
    received: [],
});

export const isStillValid = (grant: DownloadGrant | null): grant is DownloadGrant =>
    grant !== null && performance.now() < grant.validUntil;

/** The file cannot be had any more. The message is shown on the page. */
export class DownloadLost extends Error {}

const MAX_TRIES = 4;
/** The browser can keep Blobs out of memory, unlike the arrays they are made from. */
const PIECE_SIZE = 8 * 1024 * 1024;

interface Options {
    fetchFile?: (url: string, init: RequestInit) => Promise<Response>;
    waitMillis?: number;
    onProgress?: (fraction: number) => void;
}

const sizeOf = (pieces: Blob[]): number => pieces.reduce((total, piece) => total + piece.size, 0);

const receiveRest = async (grant: DownloadGrant, { fetchFile = fetch, onProgress }: Options): Promise<void> => {
    let have = sizeOf(grant.received);
    const response = await fetchFile(grant.downloadUrl, have > 0 ? { headers: { Range: `bytes=${have}-` } } : {});
    if (!response.ok) {
        if (response.status >= 500) {
            throw new Error(`Storage answered ${response.status}`);
        }
        throw new DownloadLost('The time to download this file is over, and it has been deleted.');
    }
    if (response.status !== 206) {
        // Storage sent the file from the start instead of from where it stopped.
        grant.received = [];
        have = 0;
    }

    const total = have + Number(response.headers.get('Content-Length') ?? 0);
    const reader = (response.body as ReadableStream<Uint8Array<ArrayBuffer>>).getReader();
    let waiting: Uint8Array<ArrayBuffer>[] = [];
    let waitingSize = 0;
    const keep = (): void => {
        grant.received.push(new Blob(waiting));
        waiting = [];
        waitingSize = 0;
    };
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            waiting.push(value);
            waitingSize += value.length;
            have += value.length;
            if (waitingSize >= PIECE_SIZE) keep();
            if (total > 0) onProgress?.(Math.min(1, have / total));
        }
    } finally {
        keep();
    }
};

export const openGrantedDownload = async (
    grant: DownloadGrant,
    options: Options = {}
): Promise<{ blob: Blob; name: string }> => {
    for (let attempt = 1; ; attempt++) {
        try {
            await receiveRest(grant, options);
            break;
        } catch (fault) {
            if (fault instanceof DownloadLost || attempt >= MAX_TRIES || !isStillValid(grant)) {
                throw fault;
            }
            await new Promise(resolve => setTimeout(resolve, (options.waitMillis ?? 1000) * 2 ** (attempt - 1)));
        }
    }

    try {
        return {
            blob: await decryptFile(new Blob(grant.received), grant.key, grant.ivHex),
            name: await decryptFileName(grant.encryptedNameHex, grant.nameIvHex, grant.linkKey),
        };
    } catch (fault) {
        // The passphrase was right, so the stored bytes are not the ones the sender encrypted.
        console.error('Decryption failed:', fault);
        throw new DownloadLost('This file is damaged and cannot be decrypted. Ask the sender to upload it again.');
    }
};
