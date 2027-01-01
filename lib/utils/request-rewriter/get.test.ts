import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { HttpsProxyAgent } from 'https-proxy-agent';
import { afterEach, describe, expect, it, vi } from 'vitest';

import getWrappedGet from '@/utils/request-rewriter/get';

describe('request-rewriter get wrapper', () => {
    it('passes callback when url and callback are provided', () => {
        const origin = vi.fn<(...args: any[]) => string>(() => 'ok');
        const wrapped = getWrappedGet(origin as any);
        const callback = vi.fn();

        const result = wrapped('http://example.com/test', callback);

        expect(result).toBe('ok');
        expect(origin).toHaveBeenCalledTimes(1);
        expect(origin.mock.calls[0][2]).toBe(callback);
    });

    it('falls back to origin when url parsing fails', () => {
        const origin = vi.fn(() => 'fallback');
        const wrapped = getWrappedGet(origin as any);
        const callback = vi.fn();
        const options = { href: 'http://' };

        const result = wrapped(options, callback);

        expect(result).toBe('fallback');
        expect(origin).toHaveBeenCalledWith(options, callback);
    });
});

describe('request-rewriter get wrapper with a proxy', () => {
    afterEach(() => {
        vi.doUnmock('@/utils/proxy');
        vi.resetModules();
    });

    it('asks the proxy for public addresses only with ALLOW_USER_SUPPLY_PUBLIC_DOMAIN', async () => {
        const connects: string[] = [];
        const proxy = http.createServer().on('connect', (request, socket) => {
            connects.push(request.url!);
            socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        });
        await once(proxy.listen(0, '127.0.0.1'), 'listening');
        vi.resetModules();
        vi.doMock('@/utils/proxy', () => ({ default: { agent: new HttpsProxyAgent(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}`), proxyObj: { url_regex: '.*' } } }));
        const { config } = await import('@/config');
        const { default: getFreshWrappedGet } = await import('@/utils/request-rewriter/get');
        const wrapped = getFreshWrappedGet(http.get);
        const get = async (url: string) => {
            const [response] = await once(wrapped(url), 'response');
            return response.statusCode;
        };

        await expect(get('http://10.0.0.1/')).resolves.toBe(403);
        config.feature.public_addresses_only = true;
        // 192.0.2.1 is reserved for documentation, so there is nothing to reach without the proxy
        await expect(get('http://192.0.2.1/')).resolves.toBe(403);
        await expect(get('http://10.0.0.1/')).rejects.toThrow('non-public address');
        await expect(get('http://localhost.:1/')).rejects.toThrow('non-public address');
        expect(connects).toEqual(['10.0.0.1:80', '192.0.2.1:80']);
        proxy.close();
    });
});
