import { createCipheriv, createDecipheriv, createHmac, hkdfSync, pbkdf2Sync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    decryptFile,
    decryptFileName,
    deriveAccess,
    encryptFileName,
    encryptedSizeFor,
    generateLinkKey,
    startFileEncryption,
} from './crypto';
import { linkKeyFromText } from './linkKeys';
import { encryptFile } from './testHelpers';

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
        expect(other.verifierHex).not.toBe(encrypted.verifierHex);
    }, 120000);

    it('the verifier is not the encryption key: the key cannot be exported at all', async () => {
        const encrypted = await encryptFile(randomBlob(10), PASSPHRASE, LINK_KEY);
        const { key } = await deriveAccess(PASSPHRASE, encrypted.saltHex, LINK_KEY);
        expect(key.extractable).toBe(false);
        await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();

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

describe('names shown to the person downloading', () => {
    it('cannot hide the real file type with invisible direction characters', async () => {
        // U+202E makes the rest of a name display right to left: this one is shown as "invoiceexe.pdf".
        const spoofed = 'invoice\u202Efdp.exe';
        const { encryptedNameHex, nameIvHex } = await encryptFileName(spoofed, LINK_KEY);
        expect(await decryptFileName(encryptedNameHex, nameIvHex, LINK_KEY)).toBe('invoicefdp.exe');
    });
});

// The format written out a second time with Node's own crypto, so a mistake shared by both directions
// shows.
describe('the format, checked against a separate implementation', () => {
    const SALT = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
    const IV = Buffer.from('a0a1a2a3a4a5a6a7a8a9aaab', 'hex');
    const FIXED_KEY = Buffer.alloc(32, 7).toString('base64url');

    const secretsWith = (iterations: number, linkKey: string, salt: Buffer, passphrase = PASSPHRASE) => {
        const slow = pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');
        const master = Buffer.concat([slow, Buffer.from(linkKey, 'base64url')]);
        return {
            key: Buffer.from(hkdfSync('sha256', master, salt, 'secure-vault/v3/encryption', 32)),
            verifier: Buffer.from(hkdfSync('sha256', master, salt, 'secure-vault/v3/access', 32)).toString('hex'),
        };
    };
    const nonceFor = (iv: Buffer, index: number): Buffer => {
        const nonce = Buffer.from(iv);
        nonce.writeUInt32BE((nonce.readUInt32BE(8) ^ index) >>> 0, 8);
        return nonce;
    };
    const labelFor = (index: number, isLast: boolean): Buffer => {
        const label = Buffer.alloc(5);
        label.writeUInt32BE(index, 0);
        label[4] = isLast ? 1 : 0;
        return label;
    };

    it('the secrets come from 600,000 rounds of PBKDF2 and the link key, with fixed labels', async () => {
        const expected = secretsWith(600_000, FIXED_KEY, SALT);
        const { verifierHex } = await deriveAccess(PASSPHRASE, SALT.toString('hex'), FIXED_KEY);
        expect(verifierHex).toBe(expected.verifier);
        expect(verifierHex).not.toBe(secretsWith(100_000, FIXED_KEY, SALT).verifier);
        // Fixed, because a change to the format would lock every stored file.
        expect(verifierHex).toBe('104f572efe34f6fa9126e6d8f60faf947de0a99a49d994773cddd1c6965d1bd0');
    });

    it('every chunk is encrypted with its own nonce, its position and a last-chunk mark', async () => {
        const original = randomBytes(2 * CHUNK + 99);
        const encryption = await startFileEncryption(new Blob([original]), PASSPHRASE, FIXED_KEY);
        const { key } = secretsWith(600_000, FIXED_KEY, Buffer.from(encryption.saltHex, 'hex'));
        const nonces = new Set<string>();
        for (let i = 0; i < 3; i++) {
            const chunk = Buffer.from(await encryption.encryptChunk(i));
            const nonce = nonceFor(Buffer.from(encryption.ivHex, 'hex'), i);
            nonces.add(nonce.toString('hex'));
            const decipher = createDecipheriv('aes-256-gcm', key, nonce).setAAD(labelFor(i, i === 2));
            decipher.setAuthTag(chunk.subarray(-16));
            const plain = Buffer.concat([decipher.update(chunk.subarray(0, -16)), decipher.final()]);
            expect(plain.equals(original.subarray(i * CHUNK, (i + 1) * CHUNK))).toBe(true);
        }
        expect(nonces.size).toBe(3);
    });

    it('a file encrypted elsewhere by the same rules can be opened', async () => {
        const original = randomBytes(CHUNK + 10);
        const { key: raw } = secretsWith(600_000, FIXED_KEY, SALT);
        const parts = [0, 1].map((i) => {
            const cipher = createCipheriv('aes-256-gcm', raw, nonceFor(IV, i)).setAAD(labelFor(i, i === 1));
            return Buffer.concat([cipher.update(original.subarray(i * CHUNK, (i + 1) * CHUNK)), cipher.final(), cipher.getAuthTag()]);
        });
        const { key } = await deriveAccess(PASSPHRASE, SALT.toString('hex'), FIXED_KEY);
        const opened = await decryptFile(new Blob(parts), key, IV.toString('hex'));
        expect(Buffer.from(await opened.arrayBuffer()).equals(original)).toBe(true);
    });

    it('the Node helper itself follows HKDF as written in RFC 5869', () => {
        const input = Buffer.from('some input');
        const extracted = createHmac('sha256', SALT).update(input).digest();
        const expanded = createHmac('sha256', extracted).update(Buffer.concat([Buffer.from('label'), Buffer.from([1])])).digest();
        expect(Buffer.from(hkdfSync('sha256', input, SALT, 'label', 32)).equals(expanded)).toBe(true);
    });
});

describe('small leaks and mix-ups', () => {
    it('a passphrase works whichever way the keyboard writes its accents', async () => {
        const salt = '11'.repeat(16);
        const composed = await deriveAccess('caf\u00e9 au lait 42', salt, LINK_KEY);
        const decomposed = await deriveAccess('cafe\u0301 au lait 42', salt, LINK_KEY);
        expect(decomposed.verifierHex).toBe(composed.verifierHex);
    });

    it('the encrypted name does not show how long the name is', async () => {
        const lengthOf = async (name: string) => (await encryptFileName(name, LINK_KEY)).encryptedNameHex.length;
        expect(await lengthOf('a.txt')).toBe(await lengthOf('a much longer name for a file.docx'));
        expect(await lengthOf('')).toBe(2 * (64 + 16));
        expect(await lengthOf('x'.repeat(5000))).toBe(2 * (1024 + 16)); // the most the server accepts
        const longest = await encryptFileName('y'.repeat(64), LINK_KEY);
        expect(await decryptFileName(longest.encryptedNameHex, longest.nameIvHex, LINK_KEY)).toBe('y'.repeat(64));
    });

    it('a pasted key or share link is recognised, and other text is not', () => {
        expect(linkKeyFromText(` ${LINK_KEY}\n`)).toBe(LINK_KEY);
        expect(linkKeyFromText(`https://vault.example/ticket/abc#k=${LINK_KEY}`)).toBe(LINK_KEY);
        expect(linkKeyFromText(`#k=${LINK_KEY}`)).toBe(LINK_KEY);
        for (const text of ['', 'https://vault.example/ticket/abc', `#k=${LINK_KEY.slice(1)}`, `${LINK_KEY}x`]) {
            expect(linkKeyFromText(text), text).toBeNull();
        }
    });
});
