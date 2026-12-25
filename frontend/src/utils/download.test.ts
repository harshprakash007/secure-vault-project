import { afterEach, describe, expect, it, vi } from 'vitest';
import { deriveAccess, encryptFileName, generateLinkKey } from './crypto';
import { DownloadLost, isStillValid, openGrantedDownload, toGrant, type DownloadGrant } from './download';
import { encryptFile } from './testHelpers';

const PASSPHRASE = 'correct horse battery';

const grantFor = async (content: BlobPart, secondsLeft = 300): Promise<{ grant: DownloadGrant; stored: Uint8Array<ArrayBuffer> }> => {
    const linkKey = generateLinkKey();
    const encrypted = await encryptFile(new Blob([content]), PASSPHRASE, linkKey);
    const name = await encryptFileName('notes.txt', linkKey);
    const { key } = await deriveAccess(PASSPHRASE, encrypted.saltHex, linkKey);
    return {
        stored: new Uint8Array(await encrypted.encryptedBlob.arrayBuffer()),
        grant: toGrant({
            downloadUrl: 'https://storage.test/object',
            crypto_iv: encrypted.ivHex,
            encrypted_filename: name.encryptedNameHex,
            filename_iv: name.nameIvHex,
            seconds_left: secondsLeft,
        }, key, linkKey),
    };
};

const brokenAfter = (bytes: Uint8Array<ArrayBuffer>, status = 200): Response => {
    let isSent = false;
    return new Response(new ReadableStream({
        pull(controller) {
            if (isSent) return controller.error(new TypeError('network error'));
            isSent = true;
            controller.enqueue(bytes);
        },
    }), { status });
};

const rangeOf = (init: RequestInit): string | undefined => (init.headers as Record<string, string> | undefined)?.Range;

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('fetching a granted download', () => {
    it('tries again when the connection drops, because the server grants a file only once', async () => {
        const { grant, stored } = await grantFor('hello');
        const flaky = vi.fn()
            .mockRejectedValueOnce(new TypeError('network error'))
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockResolvedValueOnce(new Response(stored));
        const { blob, name } = await openGrantedDownload(grant, { fetchFile: flaky, waitMillis: 1 });
        expect(await blob.text()).toBe('hello');
        expect(name).toBe('notes.txt');
        expect(flaky).toHaveBeenCalledTimes(3);
    });

    it('goes on from the byte where it stopped', async () => {
        const { grant, stored } = await grantFor('a longer text than before');
        const ranges: (string | undefined)[] = [];
        const progress: number[] = [];
        const fetchFile = async (_url: string, init: RequestInit): Promise<Response> => {
            ranges.push(rangeOf(init));
            return ranges.length === 1
                ? brokenAfter(stored.slice(0, 10))
                : new Response(stored.slice(10), { status: 206, headers: { 'Content-Length': String(stored.length - 10) } });
        };
        const { blob } = await openGrantedDownload(grant, { fetchFile, waitMillis: 1, onProgress: f => progress.push(f) });
        expect(await blob.text()).toBe('a longer text than before');
        expect(ranges).toEqual([undefined, 'bytes=10-']);
        expect(progress.at(-1)).toBe(1);
    });

    it('starts over if storage sends the whole file again', async () => {
        const { grant, stored } = await grantFor('hello');
        const fetchFile = vi.fn()
            .mockResolvedValueOnce(brokenAfter(stored.slice(0, 7)))
            .mockResolvedValueOnce(new Response(stored));
        const { blob } = await openGrantedDownload(grant, { fetchFile, waitMillis: 1 });
        expect(await blob.text()).toBe('hello');
    });

    it('keeps what has arrived when it gives up, for the next press of the button', async () => {
        const { grant, stored } = await grantFor('hello');
        const down = vi.fn().mockRejectedValue(new TypeError('network error')).mockResolvedValueOnce(brokenAfter(stored.slice(0, 7)));
        await expect(openGrantedDownload(grant, { fetchFile: down, waitMillis: 1 })).rejects.toThrow('network error');
        expect(down).toHaveBeenCalledTimes(4);

        const back = vi.fn().mockResolvedValue(new Response(stored.slice(7), { status: 206 }));
        const { blob } = await openGrantedDownload(grant, { fetchFile: back, waitMillis: 1 });
        expect(rangeOf(back.mock.calls[0][1])).toBe('bytes=7-');
        expect(await blob.text()).toBe('hello');
    });

    it('gives up at once when storage says the link is no longer valid', async () => {
        const { grant } = await grantFor('hello');
        const gone = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
        await expect(openGrantedDownload(grant, { fetchFile: gone, waitMillis: 1 })).rejects.toThrow(DownloadLost);
        expect(gone).toHaveBeenCalledTimes(1);
    });

    it('does not fetch a damaged file again and again: the bytes would be the same', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const { grant, stored } = await grantFor('hello');
        stored[3] ^= 1;
        const fetchFile = vi.fn().mockResolvedValue(new Response(stored));
        await expect(openGrantedDownload(grant, { fetchFile, waitMillis: 1 })).rejects.toThrow(/damaged/);
        expect(fetchFile).toHaveBeenCalledTimes(1);
    });

    it('works on a computer whose clock is wrong', async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-01-01') });
        const { grant, stored } = await grantFor('hello');
        vi.setSystemTime(new Date('2040-01-01'));
        expect(isStillValid(grant)).toBe(true);
        const { blob } = await openGrantedDownload(grant, { fetchFile: async () => new Response(stored) });
        expect(await blob.text()).toBe('hello');
    });

    it('always makes the first try, and no second one when the time is up', async () => {
        const { grant } = await grantFor('hello', 0);
        expect(isStillValid(grant)).toBe(false);
        const down = vi.fn().mockRejectedValue(new TypeError('network error'));
        await expect(openGrantedDownload(grant, { fetchFile: down, waitMillis: 1 })).rejects.toThrow('network error');
        expect(down).toHaveBeenCalledTimes(1);
    });
});
