// src/utils/crypto.ts
//
// Everything secret happens here, in the browser. The server never receives
// the passphrase, the link key, the encryption key or the file name.
//
//   passphrase + random salt
//        │  PBKDF2-SHA256, 600,000 rounds (slow on purpose, to make guessing expensive)
//        ▼
//   passphrase secret ──┐
//                       ├─ HKDF-SHA256, two labels
//   link key ───────────┘     ├──► encryption key   AES-256-GCM, stays in the browser
//   (32 random bytes,         └──► access verifier  sent to the server, which stores only its SHA-256
//    kept in the share
//    link after the #)
//
// The link key is random, so even someone holding the server's database and the
// stored file cannot test passphrase guesses: they would need the link as well.
// The passphrase still matters: it protects the file if the link alone leaks.
//
// The file name is encrypted with a key derived from the link key only, so the
// owner's dashboard can show names without asking for every passphrase.
//
// Files are encrypted in 1 MiB chunks, so memory use stays small for large files.
// Chunk i uses nonce = iv XOR i (in its last 4 bytes) and is bound to its
// position and to whether it is the last chunk, so chunks cannot be reordered,
// dropped or cut off without decryption failing.

const subtle = globalThis.crypto.subtle;

export const MIN_PASSPHRASE_LENGTH = 12;

const PBKDF2_ITERATIONS = 600000;
/** Bytes of the original file in each chunk. */
export const CHUNK_SIZE = 1024 * 1024;
const TAG_SIZE = 16;
/** Bytes of one encrypted chunk: the data plus the authentication tag. */
export const ENCRYPTED_CHUNK_SIZE = CHUNK_SIZE + TAG_SIZE;
const LINK_KEY_BYTES = 32;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Newer TypeScript versions are strict about typed-array buffer types; WebCrypto accepts any of them. */
const bytes = (value: Uint8Array): BufferSource => value as unknown as BufferSource;

const buf2hex = (buffer: ArrayBuffer | Uint8Array): string =>
    [...new Uint8Array(buffer as ArrayBuffer)].map(x => x.toString(16).padStart(2, '0')).join('');

const hex2buf = (hex: string): Uint8Array => {
    if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
        throw new Error('Malformed hex value');
    }
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
};

// ── The link key ────────────────────────────────────────────────

/** A new random link key, as URL-safe text (43 characters). */
export const generateLinkKey = (): string => {
    const raw = globalThis.crypto.getRandomValues(new Uint8Array(LINK_KEY_BYTES));
    return btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Turns link key text back into bytes. Throws if it is not a valid link key. */
const linkKeyBytes = (linkKey: string): Uint8Array => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(linkKey)) {
        throw new Error('That is not a valid file key');
    }
    const binary = atob(linkKey.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, c => c.charCodeAt(0));
};

export const isValidLinkKey = (linkKey: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(linkKey);

// ── Deriving the secrets ────────────────────────────────────────

export interface AccessSecrets {
    /** AES-256-GCM key. Not extractable, and never sent anywhere. */
    key: CryptoKey;
    /** 64 hex characters proving knowledge of the passphrase and the link key. This is what the server sees. */
    verifierHex: string;
}

const deriveSecrets = async (passphrase: string, salt: Uint8Array, linkKey: string): Promise<AccessSecrets> => {
    const passphraseKey = await subtle.importKey('raw', bytes(encoder.encode(passphrase)), 'PBKDF2', false, ['deriveBits']);
    const passphraseSecret = new Uint8Array(await subtle.deriveBits(
        { name: 'PBKDF2', salt: bytes(salt), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
        passphraseKey,
        256
    ));

    // Both inputs are needed: the slow passphrase secret and the random link key.
    const link = linkKeyBytes(linkKey);
    const combined = new Uint8Array(passphraseSecret.length + link.length);
    combined.set(passphraseSecret, 0);
    combined.set(link, passphraseSecret.length);
    const master = await subtle.importKey('raw', bytes(combined), 'HKDF', false, ['deriveKey', 'deriveBits']);

    const key = await subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: bytes(salt), info: bytes(encoder.encode('secure-vault/v3/encryption')) },
        master,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
    const verifierBits = await subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: bytes(salt), info: bytes(encoder.encode('secure-vault/v3/access')) },
        master,
        256
    );
    return { key, verifierHex: buf2hex(verifierBits) };
};

/** Re-derives the key and verifier for an existing file from its stored salt. */
export const deriveAccess = (passphrase: string, saltHex: string, linkKey: string): Promise<AccessSecrets> =>
    deriveSecrets(passphrase, hex2buf(saltHex), linkKey);

// ── File names ──────────────────────────────────────────────────

const nameKeyFor = async (linkKey: string): Promise<CryptoKey> => {
    const material = await subtle.importKey('raw', bytes(linkKeyBytes(linkKey)), 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: bytes(new Uint8Array(0)), info: bytes(encoder.encode('secure-vault/v3/filename')) },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
};

/** Removes folders and control characters from a name before it is used to save a file. */
export const safeFileName = (name: string): string => {
    const base = name.split(/[\\/]/).pop() || '';
    // eslint-disable-next-line no-control-regex
    const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').trim().slice(0, 255);
    return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'download' : cleaned;
};

export const encryptFileName = async (name: string, linkKey: string): Promise<{ encryptedNameHex: string; nameIvHex: string }> => {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const plain = encoder.encode(name).slice(0, 1024);
    const encrypted = await subtle.encrypt({ name: 'AES-GCM', iv: bytes(iv) }, await nameKeyFor(linkKey), bytes(plain));
    return { encryptedNameHex: buf2hex(encrypted), nameIvHex: buf2hex(iv) };
};

/** Decrypts a file name. Throws if the link key is not the one the name was encrypted with. */
export const decryptFileName = async (encryptedNameHex: string, nameIvHex: string, linkKey: string): Promise<string> => {
    const plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: bytes(hex2buf(nameIvHex)) },
        await nameKeyFor(linkKey),
        bytes(hex2buf(encryptedNameHex))
    );
    return safeFileName(decoder.decode(plain));
};

// ── File contents ───────────────────────────────────────────────

const chunkNonce = (iv: Uint8Array, index: number): Uint8Array => {
    const nonce = new Uint8Array(iv);
    const view = new DataView(nonce.buffer);
    view.setUint32(8, (view.getUint32(8) ^ index) >>> 0);
    return nonce;
};

const chunkLabel = (index: number, isLast: boolean): Uint8Array => {
    const label = new Uint8Array(5);
    new DataView(label.buffer).setUint32(0, index);
    label[4] = isLast ? 1 : 0;
    return label;
};

/** How many chunks a file of this size is split into. An empty file is one empty chunk. */
export const chunkCountFor = (plainSize: number): number => Math.max(1, Math.ceil(plainSize / CHUNK_SIZE));

/** Size of a file once encrypted: every chunk gains a 16-byte tag. */
export const encryptedSizeFor = (plainSize: number): number => plainSize + chunkCountFor(plainSize) * TAG_SIZE;

/** An encryption in progress: everything needed to encrypt a file chunk by chunk. */
export interface FileEncryption {
    verifierHex: string;
    saltHex: string;
    ivHex: string;
    chunkCount: number;
    encryptedSize: number;
    /** Encrypts chunk `index` (0-based) of the file and returns it. Chunks can be produced one at a time. */
    encryptChunk: (index: number) => Promise<ArrayBuffer>;
}

/**
 * Prepares to encrypt a file with a fresh salt and IV. Nothing is read from
 * the file until `encryptChunk` is called, so a large file never has to be in
 * memory all at once.
 */
export const startFileEncryption = async (file: Blob, passphrase: string, linkKey: string): Promise<FileEncryption> => {
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const { key, verifierHex } = await deriveSecrets(passphrase, salt, linkKey);
    const chunkCount = chunkCountFor(file.size);

    return {
        verifierHex,
        saltHex: buf2hex(salt),
        ivHex: buf2hex(iv),
        chunkCount,
        encryptedSize: encryptedSizeFor(file.size),
        encryptChunk: async (index: number) => {
            const plain = await file.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE).arrayBuffer();
            return subtle.encrypt(
                { name: 'AES-GCM', iv: bytes(chunkNonce(iv, index)), additionalData: bytes(chunkLabel(index, index === chunkCount - 1)) },
                key,
                plain
            );
        },
    };
};

export interface EncryptedFile {
    encryptedBlob: Blob;
    ivHex: string;
    saltHex: string;
    verifierHex: string;
}

/** Encrypts a whole file into one Blob. Used for small files. */
export const encryptFile = async (file: Blob, passphrase: string, linkKey: string): Promise<EncryptedFile> => {
    const encryption = await startFileEncryption(file, passphrase, linkKey);
    const parts: Blob[] = [];
    for (let i = 0; i < encryption.chunkCount; i++) {
        parts.push(new Blob([await encryption.encryptChunk(i)]));
    }
    return {
        encryptedBlob: new Blob(parts, { type: 'application/octet-stream' }),
        ivHex: encryption.ivHex,
        saltHex: encryption.saltHex,
        verifierHex: encryption.verifierHex,
    };
};

/**
 * Decrypts a file chunk by chunk. Throws if the key is wrong or if any part of
 * the file was changed, reordered or cut off.
 */
export const decryptFile = async (encrypted: Blob, key: CryptoKey, ivHex: string): Promise<Blob> => {
    if (encrypted.size < TAG_SIZE) {
        throw new Error('Encrypted file is too short');
    }
    const iv = hex2buf(ivHex);
    const chunkCount = Math.max(1, Math.ceil(encrypted.size / ENCRYPTED_CHUNK_SIZE));
    const parts: Blob[] = [];
    for (let i = 0; i < chunkCount; i++) {
        const chunk = await encrypted.slice(i * ENCRYPTED_CHUNK_SIZE, (i + 1) * ENCRYPTED_CHUNK_SIZE).arrayBuffer();
        const plain = await subtle.decrypt(
            { name: 'AES-GCM', iv: bytes(chunkNonce(iv, i)), additionalData: bytes(chunkLabel(i, i === chunkCount - 1)) },
            key,
            chunk
        );
        parts.push(new Blob([plain]));
    }
    return new Blob(parts, { type: 'application/octet-stream' });
};

/** Asks the browser to save a blob under the given file name. */
export const saveBlobAs = (blob: Blob, filename: string): void => {
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = safeFileName(filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(blobUrl);
};
