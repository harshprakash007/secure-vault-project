// src/utils/crypto.ts

// Helper to convert Uint8Array to Hex string without Node's Buffer
const buf2hex = (buffer: ArrayBuffer | Uint8Array) => {
    return [...new Uint8Array(buffer)]
    .map(x => x.toString(16).padStart(2, '0'))
    .join('');
};

// Helper to convert Hex strings back into Uint8Arrays
const hex2buf = (hex: string): Uint8Array => {
    const matches = hex.match(/[\da-f]{2}/gi) || [];
    return new Uint8Array(matches.map((h) => parseInt(h, 16)));
};

/**
 * Derives a strong AES-256 key from a short user PIN using PBKDF2.
 */
const deriveKey = async (pin: string, salt: Uint8Array): Promise<CryptoKey> => {
    const encoder = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
        'raw',
        encoder.encode(pin),
                                                             { name: 'PBKDF2' },
                                                             false,
                                                             ['deriveKey']
    );

    return window.crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: salt,
            iterations: 600000,
            hash: 'SHA-256'
        },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
};

/**
 * Encrypts a File object and returns the ciphertext, IV, and Salt.
 */
export const encryptFileLocally = async (file: File, pin: string) => {
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));

    const key = await deriveKey(pin, salt);
    const fileBuffer = await file.arrayBuffer();

    const encryptedBuffer = await window.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        fileBuffer
    );

    return {
        encryptedBlob: new Blob([encryptedBuffer], { type: 'application/octet-stream' }),
        ivHex: buf2hex(iv),
        saltHex: buf2hex(salt)
    };
};

/**
 * Decrypts an ArrayBuffer locally using the user's PIN, IV, and Salt.
 */
export const decryptFileLocally = async (
    encryptedBuffer: ArrayBuffer,
    pin: string,
    ivHex: string,
    saltHex: string
): Promise<ArrayBuffer> => {
    // 1. Restore the IV and Salt from the server's hex strings
    const iv = hex2buf(ivHex);
    const salt = hex2buf(saltHex);

    // 2. Re-derive the exact same 256-bit AES key used during upload
    const key = await deriveKey(pin, salt);

    // 3. Decrypt the buffer using the Web Crypto API
    const decryptedBuffer = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        encryptedBuffer
    );

    return decryptedBuffer;
};
