import '@/utils/request-rewriter';

import type dns from 'node:dns';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { config } from '@/config';
import httpCache from '@/utils/cache/http';
import got from '@/utils/got';
import ofetch from '@/utils/ofetch';
import { getPlaywrightPage } from '@/utils/playwright';
import rssParser from '@/utils/rss-parser';

import { publicLookup, publicOnly } from './public-only';

vi.mock('node:dns', async (importOriginal) => {
    const original = await importOriginal<typeof dns>();
    const lookup = (hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) =>
        hostname === 'fake-ip.test' ? (options.all ? callback(null, [{ address: '198.18.0.5', family: 4 }]) : callback(null, '198.18.0.5', 4)) : original.lookup(hostname, options, callback);
    return { ...original, default: { ...original, lookup }, lookup };
});

const lookup = (hostname: string, all: boolean) =>
    new Promise((resolve, reject) => {
        publicLookup(hostname, { all }, (error, address) => (error ? reject(error) : resolve(address)));
    });

const httpGet = (...args: unknown[]) =>
    new Promise((resolve, reject) => {
        (http.get as (...args: unknown[]) => http.ClientRequest)(...args, (response: http.IncomingMessage) => {
            // by then the connection is back in the pool of its agent
            response.resume().on('close', () => resolve(response.statusCode));
        }).on('error', reject);
    });

describe('publicLookup', () => {
    it.each(['localhost', '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.0.1', '255.255.255.255', '198.18.0.1', '::', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1'])(
        'refuses %s',
        async (hostname) => {
            await expect(lookup(hostname, false)).rejects.toThrow('non-public address');
            await expect(lookup(hostname, true)).rejects.toThrow('non-public address');
        }
    );

    it('accepts a host name that fake-IP DNS answers', async () => {
        await expect(lookup('fake-ip.test', false)).resolves.toBe('198.18.0.5');
        await expect(lookup('fake-ip.test', true)).resolves.toEqual([expect.objectContaining({ address: '198.18.0.5' })]);
    });

    it.each(['1.1.1.1', '172.32.0.1', '::ffff:1.1.1.1', '2606:4700:4700::1111'])('accepts %s', async (hostname) => {
        await expect(lookup(hostname, false)).resolves.toBe(hostname);
        await expect(lookup(hostname, true)).resolves.toEqual([expect.objectContaining({ address: hostname })]);
    });
});

describe('publicOnly', () => {
    it('checks the origin of every dispatched request', async () => {
        const dispatch = vi.fn(() => true);
        const onResponseError = vi.fn();
        const guarded = publicOnly(dispatch);

        guarded({ origin: 'http://[::1]:8500', path: '/', method: 'GET' }, { onResponseError });
        await vi.waitFor(() => expect(onResponseError).toHaveBeenCalledWith(null, expect.objectContaining({ message: expect.stringContaining('non-public address') })));
        expect(dispatch).not.toHaveBeenCalled();

        guarded({ origin: 'http://1.1.1.1', path: '/', method: 'GET' }, { onResponseError });
        await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
        expect(onResponseError).toHaveBeenCalledTimes(1);
    });
});

describe('ofetch publicOnly', () => {
    const handler = vi.fn((_req: http.IncomingMessage, res: http.ServerResponse) => res.end('internal'));
    const server = http.createServer(handler);
    let port: number;

    beforeAll(async () => {
        await once(server.listen(0, '127.0.0.1'), 'listening');
        port = (server.address() as AddressInfo).port;
    });

    afterEach(() => {
        config.feature.allow_user_supply_unsafe_domain = false;
        handler.mockClear();
    });

    afterAll(() => {
        server.close();
    });

    it.each(['127.0.0.1', 'localhost'])('refuses %s', async (hostname) => {
        await expect(ofetch(`http://${hostname}:${port}/`, { retry: 0, publicOnly: true })).rejects.toThrow('non-public address');
        expect(handler).not.toHaveBeenCalled();
    });

    it('is passed through by got', async () => {
        await expect(got(`http://127.0.0.1:${port}/`, { retry: 0, publicOnly: true })).rejects.toThrow('non-public address');
        expect(handler).not.toHaveBeenCalled();
        await expect(got(`http://127.0.0.1:${port}/`, { retry: 0 })).resolves.toMatchObject({ body: 'internal' });
    });

    it('is off by default', async () => {
        await expect(ofetch(`http://127.0.0.1:${port}/`, { retry: 0 })).resolves.toBe('internal');
    });

    it('is off when ALLOW_USER_SUPPLY_UNSAFE_DOMAIN is enabled', async () => {
        config.feature.allow_user_supply_unsafe_domain = true;
        await expect(ofetch(`http://127.0.0.1:${port}/`, { retry: 0, publicOnly: true })).resolves.toBe('internal');
    });
});

describe('ALLOW_USER_SUPPLY_PUBLIC_DOMAIN', () => {
    const handler = vi.fn((_req: http.IncomingMessage, res: http.ServerResponse) => res.end('internal'));
    const upgrade = vi.fn((_req: http.IncomingMessage, socket: Duplex) => socket.destroy());
    const server = http.createServer(handler).on('upgrade', upgrade);
    let port: number;

    beforeAll(async () => {
        await once(server.listen(0, '127.0.0.1'), 'listening');
        port = (server.address() as AddressInfo).port;
    });

    beforeEach(() => {
        config.feature.allow_user_supply_unsafe_domain = true;
        config.feature.public_addresses_only = true;
    });

    afterEach(() => {
        config.feature.allow_user_supply_unsafe_domain = false;
        config.feature.public_addresses_only = false;
        handler.mockClear();
        upgrade.mockClear();
    });

    afterAll(() => {
        server.close();
    });

    it.each(['127.0.0.1', 'localhost'])('refuses %s to requests that do not ask for it', async (hostname) => {
        const url = `http://${hostname}:${port}/`;
        await expect(ofetch(url, { retry: 0 })).rejects.toThrow('non-public address');
        await expect(got(url, { retry: 0 })).rejects.toThrow('non-public address');
        await expect(fetch(url)).rejects.toMatchObject({ cause: { message: expect.stringContaining('non-public address') } });
        await expect(httpGet(url)).rejects.toThrow(`Refused to request ${hostname}: non-public address`);
        await expect(rssParser.parseURL(url)).rejects.toThrow('non-public address');
        expect(handler).not.toHaveBeenCalled();
    });

    it.each(['127.0.0.1', '0x7f.1', '2130706433', '::1', '[::1]', '::ffff:127.0.0.1', 'localhost'])('refuses the host name %s in the options of http.get', async (hostname) => {
        await expect(httpGet({ hostname, port, path: '/' })).rejects.toThrow('non-public address');
        await expect(httpGet({ host: hostname, port, path: '/' })).rejects.toThrow('non-public address');
        await expect(httpGet('http://example.com/', { hostname, port })).rejects.toThrow('non-public address');
        expect(handler).not.toHaveBeenCalled();
    });

    it('does not reuse a connection that was opened without the check', async () => {
        config.feature.public_addresses_only = false;
        await expect(httpGet(`http://localhost:${port}/`)).resolves.toBe(200);
        config.feature.public_addresses_only = true;
        await expect(httpGet(`http://localhost:${port}/`)).rejects.toThrow('non-public address');
        expect(handler).toHaveBeenCalledTimes(1);
    });

    it('lets services from the configuration have a private address', async () => {
        await expect(ofetch(`http://127.0.0.1:${port}/`, { retry: 0, publicOnly: false })).resolves.toBe('internal');

        vi.spyOn(config.httpCache, 'url', 'get').mockReturnValue(`http://127.0.0.1:${port}`);
        vi.spyOn(config.httpCache, 'token', 'get').mockReturnValue('token');
        httpCache.init();
        await httpCache.set('key', 'value');
        expect(handler).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'PUT' }), expect.anything());
    });

    it.each(['playwrightWSEndpoint', 'playwrightCDPEndpoint'] as const)('lets %s have a private address', async (endpoint) => {
        config[endpoint] = `ws://127.0.0.1:${port}/browser`;
        await expect(getPlaywrightPage('http://example.com/')).rejects.not.toThrow('non-public address');
        config[endpoint] = undefined;
        expect(upgrade).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('/browser') }), expect.anything(), expect.anything());
    });
});
