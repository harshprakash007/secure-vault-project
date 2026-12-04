import { describe, expect, it } from 'vitest';
import {
    decryptFile,
    decryptFileName,
    deriveAccess,
    encryptFile,
    encryptFileName,
    encryptedSizeFor,
    generateLinkKey,
    startFileEncryption,
} from './crypto';

const PASSPHRASE = 'correct horse battery';
const CHUNK = 1024 * 1024;
const LINK_KEY = generateLinkKey();

const randomBlob = (size: number): Blob => {
    const bytes = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += 65536) {
        crypto.getRandomValues(bytes.subarray(offset, Math.min(size, offset + 65536)));
    }
    return new Blob([bytes]);
};

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

describe('file encryption', () => {
    it('round-trips files of awkward sizes, including empty and multi-chunk', async () => {
        for (const size of [0, 1, 1000, CHUNK - 1, CHUNK, CHUNK + 1, 2 * CHUNK + 12345]) {
            const original = randomBlob(size);
            const encrypted = await encryptFile(original, PASSPHRASE, LINK_KEY);
            const { key } = await deriveAccess(PASSPHRASE, encrypted.saltHex, LINK_KEY);
            const decrypted = await decryptFile(encrypted.encryptedBlob, key, encrypted.ivHex);
            expect(encrypted.encryptedBlob.size).toBe(encryptedSizeFor(size));
            expect(decrypted.size).toBe(size);
            expect(await bytesOf(decrypted)).toEqual(await bytesOf(original));
        }
    }, 120000);

    it('gives the same verifier for the same passphrase and salt, and a different one otherwise', async () => {
        const encrypted = await encryptFile(randomBlob(10), PASSPHRASE, LINK_KEY);
        const again = await deriveAccess(PASSPHRASE, encrypted.saltHex, LINK_KEY);
        const wrong = await deriveAccess(PASSPHRASE + '!', encrypted.saltHex, LINK_KEY);
        const other = await encryptFile(randomBlob(10), PASSPHRASE, LINK_KEY);

        expect(encrypted.verifierHex).toMatch(/^[0-9a-f]{64}$/);
        expect(again.verifierHex).toBe(encrypted.verifierHex);
        expect(wrong.verifierHex).not.toBe(encrypted.verifierHex);
        expect(other.verifierHex).not.toBe(encrypted.verifierHex); // a fresh salt per file
    }, 120000);

    it('the verifier is not the encryption key: the key cannot be exported at all', async () => {
        const encrypted = await encryptFile(randomBlob(10), PASSPHRASE, LINK_KEY);
        const { key } = await deriveAccess(PASSPHRASE, encrypted.saltHex, LINK_KEY);
        expect(key.extractable).toBe(false);
        await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();

        // Using the verifier bytes as an AES key must fail to decrypt.
        const verifierBytes = Uint8Array.from(encrypted.verifierHex.match(/../g)!.map(h => parseInt(h, 16)));
        const fakeKey = await crypto.subtle.importKey('raw', verifierBytes, 'AES-GCM', false, ['decrypt']);
        await expect(decryptFile(encrypted.encryptedBlob, fakeKey, encrypted.ivHex)).rejects.toThrow();
    }, 120000);

    it('refuses a wrong passphrase', async () => {
        const encrypted = await encryptFile(randomBlob(5000), PASSPHRASE, LINK_KEY);
        const { key } = await deriveAccess('a different passphrase', encrypted.saltHex, LINK_KEY);
        await expect(decryptFile(encrypted.encryptedBlob, key, encrypted.ivHex)).rejects.toThrow();
    }, 120000);

    it('detects a changed byte, swapped chunks, and a file cut short', async () => {
        const encrypted = await encryptFile(randomBlob(3 * CHUNK), PASSPHRASE, LINK_KEY);
        const { key } = await deriveAccess(PASSPHRASE, encrypted.saltHex, LINK_KEY);
        const bytes = await bytesOf(encrypted.encryptedBlob);
        const part = CHUNK + 16;

        const flipped = bytes.slice();
        flipped[part + 5] ^= 1;
        await expect(decryptFile(new Blob([flipped]), key, encrypted.ivHex)).rejects.toThrow();

        const swapped = new Blob([bytes.slice(part, 2 * part), bytes.slice(0, part), bytes.slice(2 * part)]);
        await expect(decryptFile(swapped, key, encrypted.ivHex)).rejects.toThrow();

        const cutShort = new Blob([bytes.slice(0, 2 * part)]);
        await expect(decryptFile(cutShort, key, encrypted.ivHex)).rejects.toThrow();
    }, 120000);
});

describe('the link key', () => {
    it('is 43 URL-safe characters and different every time', () => {
        const keys = new Set(Array.from({ length: 50 }, generateLinkKey));
        expect(keys.size).toBe(50);
        for (const key of keys) {
            expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
        }
    });

    it('is required as well as the passphrase: the right passphrase with another key fails', async () => {
        const encrypted = await encryptFile(randomBlob(2000), PASSPHRASE, LINK_KEY);
        const otherKey = await deriveAccess(PASSPHRASE, encrypted.saltHex, generateLinkKey());
        expect(otherKey.verifierHex).not.toBe(encrypted.verifierHex);
        await expect(decryptFile(encrypted.encryptedBlob, otherKey.key, encrypted.ivHex)).rejects.toThrow();
    }, 120000);

    it('rejects text that is not a link key', async () => {
        await expect(deriveAccess(PASSPHRASE, '00'.repeat(16), 'too-short')).rejects.toThrow();
    });
});

describe('encrypting a file one chunk at a time', () => {
    it('gives the same result as encrypting it whole, so parts can be uploaded as they are made', async () => {
        const original = randomBlob(2 * CHUNK + 500);
        const encryption = await startFileEncryption(original, PASSPHRASE, LINK_KEY);
        expect(encryption.chunkCount).toBe(3);
        expect(encryption.encryptedSize).toBe(2 * CHUNK + 500 + 3 * 16);

        // Produce the chunks out of order, as separate uploads might.
        const chunks = [await encryption.encryptChunk(2), await encryption.encryptChunk(0), await encryption.encryptChunk(1)];
        const assembled = new Blob([chunks[1], chunks[2], chunks[0]]);
        expect(assembled.size).toBe(encryption.encryptedSize);

        const { key } = await deriveAccess(PASSPHRASE, encryption.saltHex, LINK_KEY);
        const decrypted = await decryptFile(assembled, key, encryption.ivHex);
        expect(await bytesOf(decrypted)).toEqual(await bytesOf(original));
    }, 120000);
});

describe('file names', () => {
    it('round-trip with the link key and cannot be read with another key', async () => {
        const { encryptedNameHex, nameIvHex } = await encryptFileName('Q3 salaries — final.xlsx', LINK_KEY);
        expect(encryptedNameHex).toMatch(/^[0-9a-f]+$/);
        expect(encryptedNameHex).not.toContain(Buffer.from('salaries').toString('hex'));
        expect(await decryptFileName(encryptedNameHex, nameIvHex, LINK_KEY)).toBe('Q3 salaries — final.xlsx');
        await expect(decryptFileName(encryptedNameHex, nameIvHex, generateLinkKey())).rejects.toThrow();
    });

    it('are made safe after decryption, whatever the uploader put in them', async () => {
        const evil = await encryptFileName('../../etc/passwd"\r\n.txt', LINK_KEY);
        const name = await decryptFileName(evil.encryptedNameHex, evil.nameIvHex, LINK_KEY);
        expect(name).not.toMatch(/["\r\n\/\\]/);
        expect(name.length).toBeGreaterThan(0);
    });
});
