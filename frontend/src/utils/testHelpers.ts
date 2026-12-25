import { startFileEncryption } from './crypto';

export interface EncryptedFile {
    encryptedBlob: Blob;
    ivHex: string;
    saltHex: string;
    verifierHex: string;
}

export const encryptFile = async (file: Blob, passphrase: string, linkKey: string): Promise<EncryptedFile> => {
    const encryption = await startFileEncryption(file, passphrase, linkKey);
    const parts: ArrayBuffer[] = [];
    for (let i = 0; i < encryption.chunkCount; i++) {
        parts.push(await encryption.encryptChunk(i));
    }
    return {
        encryptedBlob: new Blob(parts, { type: 'application/octet-stream' }),
        ivHex: encryption.ivHex,
        saltHex: encryption.saltHex,
        verifierHex: encryption.verifierHex,
    };
};
