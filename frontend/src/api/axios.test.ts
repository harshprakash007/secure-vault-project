import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, expect, it, vi, describe } from 'vitest';
import networkClient, { setSessionEndedHandler } from './axios';

const serverWhere = (renewal: () => number | 'no connection') => {
    let isRenewed = false;
    const seen: string[] = [];
    networkClient.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        seen.push(config.url as string);
        let status: number | 'no connection' = isRenewed ? 200 : 401;
        if (config.url === '/identity/renew') {
            status = renewal();
            isRenewed = status === 200;
        }
        if (status === 'no connection') throw new AxiosError('Network Error', 'ERR_NETWORK', config);
        const response = { status, data: {}, statusText: '', headers: {}, config };
        if (status >= 400) throw new AxiosError('refused', 'ERR', config, {}, response);
        return response;
    };
    return seen;
};

const ended = vi.fn();
setSessionEndedHandler(ended);
afterEach(() => { ended.mockClear(); });

describe('a request with an expired session', () => {
    it('renews the session once and is sent again', async () => {
        const seen = serverWhere(() => 200);
        expect((await networkClient.get('/assets/index')).status).toBe(200);
        expect(seen).toEqual(['/assets/index', '/identity/renew', '/assets/index']);
        expect(ended).not.toHaveBeenCalled();
    });

    it('signs out only when the server says the session is over', async () => {
        for (const passing of ['no connection', 429, 503] as const) {
            serverWhere(() => passing);
            await expect(networkClient.get('/assets/index')).rejects.toThrow();
        }
        expect(ended).not.toHaveBeenCalled();
        serverWhere(() => 401);
        await expect(networkClient.get('/assets/index')).rejects.toThrow();
        expect(ended).toHaveBeenCalledTimes(1);
    });

    it('leaves a wrong passphrase alone', async () => {
        const seen = serverWhere(() => 200);
        await expect(networkClient.post('/assets/download/x')).rejects.toThrow();
        await expect(networkClient.post('/assets/ticket/download/x')).rejects.toThrow();
        expect(seen).not.toContain('/identity/renew');
    });
});
