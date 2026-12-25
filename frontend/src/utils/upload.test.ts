import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import networkClient from '../api/axios';
import { forgetLinkKey, recallLinkKey } from './linkKeys';
import { encryptAndUpload, withRetries } from './upload';

const answered = (status: number): Error => Object.assign(new Error(`answered ${status}`), { response: { status } });

describe('trying again over a bad connection', () => {
    it('happens after a dropped connection or a server error', async () => {
        const work = vi.fn()
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockRejectedValueOnce(answered(503))
            .mockResolvedValue('sent');
        expect(await withRetries(work, 1)).toBe('sent');
        expect(work).toHaveBeenCalledTimes(3);
    });

    it('does not happen after a refusal', async () => {
        const work = vi.fn().mockRejectedValue(answered(409));
        await expect(withRetries(work, 1)).rejects.toThrow('409');
        expect(work).toHaveBeenCalledTimes(1);
    });

    it('ends after four tries', async () => {
        const work = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(withRetries(work, 1)).rejects.toThrow('Failed to fetch');
        expect(work).toHaveBeenCalledTimes(4);
    });

    it('ends at once when cancelled, also while waiting for the next try', async () => {
        const controller = new AbortController();
        const work = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        const result = withRetries(work, 60_000, controller.signal);
        setTimeout(() => controller.abort(), 5);
        work.mockImplementation(async () => { controller.signal.throwIfAborted(); });
        await expect(result).rejects.toThrow(/abort/i);
        expect(work).toHaveBeenCalledTimes(2);
    });
});

describe('uploading a file', () => {
    const FILE = new File(['hello'], 'notes.txt');
    const ASSET = 'the-asset';
    const post = vi.spyOn(networkClient, 'post');
    const get = vi.spyOn(networkClient, 'get');
    const put = vi.spyOn(axios, 'put');
    const upload = (options = {}) => encryptAndUpload(FILE, 'correct horse battery', { waitMillis: 1, ...options });
    const callsTo = (url: string) => post.mock.calls.filter(call => call[0] === url);

    beforeEach(() => {
        get.mockResolvedValue({ data: { mode: 'single', storageKey: 'key', assetId: ASSET, uploadUrl: 'https://storage.test' } });
        put.mockResolvedValue({});
        post.mockResolvedValue({ data: { asset: { id: ASSET } } });
    });
    afterEach(() => {
        forgetLinkKey(ASSET);
        vi.clearAllMocks();
    });

    it('keeps the key before the file is recorded, so a lost answer cannot lose the file', async () => {
        const keyAtConfirm: (string | null)[] = [];
        post.mockImplementation(async (url) => {
            if (url === '/assets/confirm-upload') keyAtConfirm.push(recallLinkKey(ASSET));
            throw new TypeError('network error');
        });
        await expect(upload()).rejects.toThrow('network error');
        expect(keyAtConfirm).toHaveLength(4);
        expect(keyAtConfirm[0]).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(recallLinkKey(ASSET)).toBe(keyAtConfirm[0]); // the file may exist
    });

    it('forgets the key when the server refuses the file', async () => {
        post.mockRejectedValue(answered(409));
        await expect(upload()).rejects.toThrow('409');
        expect(recallLinkKey(ASSET)).toBeNull();
    });

    it('says so when the browser cannot store the key', async () => {
        // Node has no window.localStorage.
        expect((await upload()).isKeySaved).toBe(false);
        expect(recallLinkKey(ASSET)).not.toBeNull();

        const stored = new Map<string, string>();
        vi.stubGlobal('window', { localStorage: { setItem: (k: string, v: string) => stored.set(k, v), removeItem: () => undefined } });
        expect((await upload()).isKeySaved).toBe(true);
        expect(stored.size).toBe(1);
        vi.unstubAllGlobals();
    });

    it('gives the reserved space back when it is cancelled or fails', async () => {
        const controller = new AbortController();
        put.mockImplementation(async () => {
            controller.abort();
            throw new Error('canceled');
        });
        await expect(upload({ signal: controller.signal })).rejects.toThrow('canceled');
        expect(put).toHaveBeenCalledTimes(1);
        expect(callsTo('/assets/cancel-upload')).toEqual([['/assets/cancel-upload', { storage_key: 'key' }]]);
        expect(callsTo('/assets/confirm-upload')).toHaveLength(0);
        expect(recallLinkKey(ASSET)).toBeNull();
    });

    it('never sends the passphrase, the key or the name', async () => {
        await upload();
        const sent = JSON.stringify([...post.mock.calls, ...get.mock.calls]);
        expect(sent).not.toContain('correct horse');
        expect(sent).not.toContain('notes');
        expect(sent).not.toContain(recallLinkKey(ASSET));
    });
});
