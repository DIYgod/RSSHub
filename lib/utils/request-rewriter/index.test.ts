// oxlint-disable unicorn-js/no-global-object-property-assignment
import { once } from 'node:events';
import type { OutgoingHttpHeaders } from 'node:http';
import http from 'node:http';
import https from 'node:https';

import { HttpsProxyAgent } from 'https-proxy-agent';
import type { Dispatcher, RequestInfo } from 'undici';
import undici from 'undici';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { PRESETS } from '@/utils/header-generator';

const connectOf = (dispatcher: Dispatcher) => dispatcher[Object.getOwnPropertySymbols(dispatcher).find((s) => s.description === 'options')!].connect;
const requestTlsOf = (dispatcher: Dispatcher) => dispatcher[Object.getOwnPropertySymbols(dispatcher).find((s) => s.description === 'request tls settings')!];

const originalGlobals = {
    fetch,
    Headers,
    FormData,
    Request,
    Response,
};
const originalHttp = {
    get: http.get,
    request: http.request,
};
const originalHttps = {
    get: https.get,
    request: https.request,
};
const originalEnv = {
    PROXY_URI: process.env.PROXY_URI,
    PROXY_AUTH: process.env.PROXY_AUTH,
    PROXY_URL_REGEX: process.env.PROXY_URL_REGEX,
};

process.env.PROXY_URI = 'http://rsshub.proxy:2333/';
process.env.PROXY_AUTH = 'rsshubtest';
process.env.PROXY_URL_REGEX = 'headers';

await import('@/utils/request-rewriter');
const { config } = await import('@/config');
const { default: ofetch } = await import('@/utils/ofetch');

const createJsonResponse = () =>
    undici.Response.json(
        { ok: true },
        {
            headers: {
                'content-type': 'application/json',
            },
        }
    );

const lastRequestHeaders = (input: RequestInfo | undefined) => {
    if (!(input instanceof undici.Request)) {
        throw new TypeError('undici.fetch was not called with a Request');
    }
    return input.headers;
};

describe('request-rewriter', () => {
    afterAll(() => {
        globalThis.fetch = originalGlobals.fetch;
        globalThis.Headers = originalGlobals.Headers;
        globalThis.FormData = originalGlobals.FormData;
        globalThis.Request = originalGlobals.Request;
        globalThis.Response = originalGlobals.Response;

        http.get = originalHttp.get;
        http.request = originalHttp.request;
        https.get = originalHttps.get;
        https.request = originalHttps.request;

        if (originalEnv.PROXY_URI === undefined) {
            delete process.env.PROXY_URI;
        } else {
            process.env.PROXY_URI = originalEnv.PROXY_URI;
        }
        if (originalEnv.PROXY_AUTH === undefined) {
            delete process.env.PROXY_AUTH;
        } else {
            process.env.PROXY_AUTH = originalEnv.PROXY_AUTH;
        }
        if (originalEnv.PROXY_URL_REGEX === undefined) {
            delete process.env.PROXY_URL_REGEX;
        } else {
            process.env.PROXY_URL_REGEX = originalEnv.PROXY_URL_REGEX;
        }
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('fetch', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            await (await fetch('http://rsshub.test/headers')).json();
        } catch {
            // ignore
        }

        // headers
        const headers = lastRequestHeaders(fetchSpy.mock.lastCall?.[0]);
        expect(headers.get('user-agent')).toMatch(/Chrome/);
        expect(headers.get('accept')).toBeDefined();
        expect(headers.get('referer')).toBe('http://rsshub.test');
        expect(headers.get('sec-ch-ua')).toBeDefined();
        expect(headers.get('sec-ch-ua-mobile')).toBeDefined();
        expect(headers.get('sec-ch-ua-platform')).toBeDefined();
        expect(headers.get('sec-fetch-site')).toBeDefined();
        expect(headers.get('sec-fetch-mode')).toBeDefined();
        expect(headers.get('sec-fetch-user')).toBeDefined();
        expect(headers.get('sec-fetch-dest')).toBeDefined();

        // proxy
        const options = fetchSpy.mock.lastCall?.[1];
        const agentKey = Object.getOwnPropertySymbols(options?.dispatcher).find((s) => s.description === 'proxy agent options');
        const agentUri = agentKey ? options?.dispatcher?.[agentKey].uri : null;
        expect(agentUri).toBe(process.env.PROXY_URI);

        // proxy auth
        const headersKey = Object.getOwnPropertySymbols(options?.dispatcher).find((s) => s.description === 'proxy headers');
        const agentHeaders = headersKey ? options?.dispatcher?.[headersKey] : null;
        expect(agentHeaders['proxy-authorization']).toBe(`Basic ${process.env.PROXY_AUTH}`);

        // url regex not match
        {
            try {
                await (await fetch('http://rsshub.test/rss')).json();
            } catch {
                // ignore
            }
            const options = fetchSpy.mock.lastCall?.[1];
            expect(options?.dispatcher).toBeUndefined();
        }
    });

    it('ofetch', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            await ofetch('http://rsshub.test/headers', {
                retry: 0,
            });
        } catch {
            // ignore
        }

        // headers
        const headers = lastRequestHeaders(fetchSpy.mock.lastCall?.[0]);
        expect(headers.get('user-agent')).toMatch(/Chrome/);
        expect(headers.get('accept')).toBeDefined();
        expect(headers.get('referer')).toBe('http://rsshub.test');
        expect(headers.get('sec-ch-ua')).toBeDefined();
        expect(headers.get('sec-ch-ua-mobile')).toBeDefined();
        expect(headers.get('sec-ch-ua-platform')).toBeDefined();
        expect(headers.get('sec-fetch-site')).toBeDefined();
        expect(headers.get('sec-fetch-mode')).toBeDefined();
        expect(headers.get('sec-fetch-user')).toBeDefined();
        expect(headers.get('sec-fetch-dest')).toBeDefined();

        // proxy
        const options = fetchSpy.mock.lastCall?.[1];
        const agentKey = Object.getOwnPropertySymbols(options?.dispatcher).find((s) => s.description === 'proxy agent options');
        const agentUri = agentKey ? options?.dispatcher?.[agentKey].uri : null;
        expect(agentUri).toBe(process.env.PROXY_URI);

        // proxy auth
        const headersKey = Object.getOwnPropertySymbols(options?.dispatcher).find((s) => s.description === 'proxy headers');
        const agentHeaders = headersKey ? options?.dispatcher?.[headersKey] : null;
        expect(agentHeaders['proxy-authorization']).toBe(`Basic ${process.env.PROXY_AUTH}`);

        // url regex not match
        {
            try {
                await ofetch('http://rsshub.test/rss', {
                    retry: 0,
                });
            } catch {
                // ignore
            }
            const options = fetchSpy.mock.lastCall?.[1];
            expect(options?.dispatcher).toBeUndefined();
        }
    });

    it('ofetch custom ua', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));
        const userAgent = config.trueUA;

        try {
            await ofetch('http://rsshub.test/headers', {
                retry: 0,
                headers: {
                    'user-agent': userAgent,
                },
            });
        } catch {
            // ignore
        }

        // headers
        const headers = lastRequestHeaders(fetchSpy.mock.lastCall?.[0]);
        expect(headers.get('user-agent')).toBe(userAgent);
    });

    it('ofetch allowH2: false forces HTTP/1.1 on the dispatcher in use', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));
        const base = new undici.Agent();
        const dispatchSpy = vi.spyOn(base, 'dispatch').mockImplementation(() => true);

        try {
            await ofetch('http://rsshub.test/h1', { retry: 0, dispatcher: base, allowH2: false });
        } catch {
            // ignore
        }

        const options = fetchSpy.mock.lastCall?.[1];
        options?.dispatcher?.dispatch({ origin: 'http://rsshub.test', path: '/h1', method: 'GET' }, {});
        expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ allowH2: false }), expect.anything());

        try {
            await ofetch('http://rsshub.test/h2', { retry: 0, dispatcher: base });
        } catch {
            // ignore
        }
        expect(fetchSpy.mock.lastCall?.[1]?.dispatcher).toBeUndefined();
    });

    it('ofetch minVersion sets the TLS floor on the dispatcher in use', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            await ofetch('http://rsshub.test/tls', { retry: 0, minVersion: 'TLSv1.3' });
        } catch {
            // ignore
        }
        const direct = fetchSpy.mock.lastCall?.[1]?.dispatcher;
        expect(direct).toBeInstanceOf(undici.Agent);
        expect(connectOf(direct!)).toMatchObject({ preferH2: true, minVersion: 'TLSv1.3' });

        try {
            await ofetch('http://rsshub.test/headers', { retry: 0, minVersion: 'TLSv1.3' });
        } catch {
            // ignore
        }
        const proxied = fetchSpy.mock.lastCall?.[1]?.dispatcher;
        expect(proxied).toBeInstanceOf(undici.ProxyAgent);
        expect(requestTlsOf(proxied!).minVersion).toBe('TLSv1.3');

        try {
            await ofetch('http://rsshub.test/tls', { retry: 0 });
        } catch {
            // ignore
        }
        expect(fetchSpy.mock.lastCall?.[1]?.dispatcher).toBeUndefined();
    });

    it('ofetch ecdhCurve sets the key agreement curve on the dispatcher in use', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            await ofetch('http://rsshub.test/tls', { retry: 0, ecdhCurve: 'P-256' });
        } catch {
            // ignore
        }
        const direct = fetchSpy.mock.lastCall?.[1]?.dispatcher;
        expect(direct).toBeInstanceOf(undici.Agent);
        expect(connectOf(direct!)).toMatchObject({ preferH2: true, ecdhCurve: 'P-256' });

        try {
            await ofetch('http://rsshub.test/headers', { retry: 0, ecdhCurve: 'P-256' });
        } catch {
            // ignore
        }
        const proxied = fetchSpy.mock.lastCall?.[1]?.dispatcher;
        expect(proxied).toBeInstanceOf(undici.ProxyAgent);
        expect(requestTlsOf(proxied!).ecdhCurve).toBe('P-256');
    });

    it('ofetch header preset', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            await ofetch('http://rsshub.test/headers', {
                retry: 0,
                headerGeneratorOptions: PRESETS.MODERN_WINDOWS_CHROME,
            });
        } catch {
            // ignore
        }

        // headers
        const headers = lastRequestHeaders(fetchSpy.mock.lastCall?.[0]);
        expect(headers.get('user-agent')).toBeDefined();
        expect(headers.get('accept')).toBeDefined();
        expect(headers.get('referer')).toBe('http://rsshub.test');
        expect(headers.get('sec-ch-ua')).toBeDefined();
        expect(headers.get('sec-ch-ua-mobile')).toBe('?0');
        expect(headers.get('sec-ch-ua-platform')).toBe('"Windows"');
        expect(headers.get('sec-fetch-site')).toBeDefined();
        expect(headers.get('sec-fetch-mode')).toBeDefined();
        expect(headers.get('sec-fetch-user')).toBeDefined();
        expect(headers.get('sec-fetch-dest')).toBeDefined();
    });

    it('http', async () => {
        const httpSpy = vi.spyOn(http, 'request');

        try {
            await once(http.request('http://rsshub.test/headers', {}).end(), 'response');
        } catch {
            // ignore
        }

        // headers
        const options = httpSpy.mock.lastCall?.[1];
        const headers = options?.headers as OutgoingHttpHeaders | undefined;
        expect(headers?.['user-agent']).toMatch(/Chrome/);
        expect(headers?.accept).toBeDefined();
        expect(headers?.referer).toBe('http://rsshub.test');

        // proxy
        const agent = options?.agent;
        if (!(agent instanceof HttpsProxyAgent)) {
            throw new TypeError('the rewriter did not attach an HttpsProxyAgent');
        }
        expect(agent.proxy.href).toBe(process.env.PROXY_URI);
        const proxyHeaders = agent.proxyHeaders as OutgoingHttpHeaders;
        expect(proxyHeaders['proxy-authorization']).toBe(`Basic ${process.env.PROXY_AUTH}`);

        // url regex not match
        {
            try {
                await once(http.request('http://rsshub.test/rss', {}).end(), 'response');
            } catch {
                // ignore
            }
            const options = httpSpy.mock.lastCall?.[1];
            expect(options?.agent).toBeUndefined();
        }
    });

    it('rate limiter', async () => {
        vi.useFakeTimers();
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            const { default: wrappedFetch } = await import('@/utils/request-rewriter/fetch');
            const time = performance.now();
            const tasks = Array.from({ length: 20 }, () => wrappedFetch('http://rsshub.test/headers'));

            await vi.advanceTimersByTimeAsync(3000);
            await Promise.all(tasks);

            expect(fetchSpy).toHaveBeenCalledTimes(20);
            expect(performance.now() - time).toBeGreaterThan(1500);
        } finally {
            vi.useRealTimers();
            fetchSpy.mockRestore();
        }
    }, 20000);

    it('rate limiter with REQUEST_MAX_PER_SECOND', async () => {
        vi.stubEnv('REQUEST_MAX_PER_SECOND', '100');
        vi.resetModules();
        vi.useFakeTimers();
        const { default: undici } = await import('undici');
        const fetchSpy = vi.spyOn(undici, 'fetch').mockImplementation(() => Promise.resolve(createJsonResponse()));

        try {
            const { default: wrappedFetch } = await import('@/utils/request-rewriter/fetch');
            const tasks = Array.from({ length: 50 }, () => wrappedFetch('http://rsshub.test/headers'));

            // 50 requests take half a second, not five
            await vi.advanceTimersByTimeAsync(700);
            expect(fetchSpy).toHaveBeenCalledTimes(50);
            await Promise.all(tasks);
        } finally {
            vi.useRealTimers();
            fetchSpy.mockRestore();
            vi.unstubAllEnvs();
            vi.resetModules();
        }
    });
});
