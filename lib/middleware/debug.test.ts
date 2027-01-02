import { load } from 'cheerio';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import app from '@/app';

process.env.NODE_NAME = 'mock';

describe('debug', () => {
    it('debug', async () => {
        const response1 = await app.request('/test/1');
        const etag = response1.headers.get('etag');
        await app.request('/test/1', {
            headers: {
                'If-None-Match': etag!,
            },
        });
        await app.request('/test/2');
        await app.request('/test/empty');
        await app.request('/test/empty');

        const response = await app.request('/');

        const html = await response.text();
        const $ = load(html);
        $('.debug-item').each((index, item) => {
            const key = $(item).find('.debug-key').html()?.trim();
            const value = $(item).find('.debug-value').html()?.trim();
            switch (key) {
                case 'Node Name:':
                    expect(value).toBe('mock');
                    break;
                case 'Request Amount:':
                    expect(value).toBe('6');
                    break;
                case 'ETag Matched:':
                    expect(value).toBe('1');
                    break;
                default:
            }
        });
    });
});

const loadApp = async () => {
    vi.resetModules();
    const { default: app } = await import('@/app');
    const { getDebugInfo } = await import('@/utils/debug-info');
    return { app, debug: getDebugInfo() };
};

describe('the paths kept for the debug page', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('has the paths of requests and of errors', async () => {
        const { app, debug } = await loadApp();
        await app.request('/test/1');
        await app.request('/test/error');
        await app.request('/not/a/route');
        expect(debug.paths).toEqual({ '/test/1': 1, '/test/error': 1, '/not/a/route': 1 });
        expect(debug.errorPaths).toEqual({ '/test/error': 1, '/not/a/route': 1 });
    });

    it('has no path of a request that access control refuses', async () => {
        vi.stubEnv('ACCESS_KEY', 'key');
        const { app, debug } = await loadApp();
        const responses = await Promise.all(['/test/1', '/not/a/route', '/test/1?key=wrong', '/test/error?key=key'].map((path) => app.request(path)));
        expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 503]);
        expect(debug.paths).toEqual({ '/test/error': 1 });
        expect(debug.errorPaths).toEqual({ '/test/error': 1 });
        // The numbers of the page stay as they were
        expect(debug).toMatchObject({ request: 1, error: 4 });
    });

    it('has the path of a route that refuses by itself', async () => {
        const { debug } = await loadApp();
        const { default: RejectError } = await import('@/errors/types/reject');
        const { errorHandler } = await import('@/errors');
        const { default: middleware } = await import('@/middleware/debug');
        const route = new Hono();
        route.use(middleware);
        route.onError(errorHandler);
        route.get('/private', () => {
            throw new RejectError('This user is private');
        });
        const response = await route.request('/private');
        expect(response.status).toBe(403);
        expect(debug.errorPaths).toEqual({ '/private': 1 });
    });

    it('has no path that is longer than 512 characters', async () => {
        const { app, debug } = await loadApp();
        const response = await app.request(`/${'x'.repeat(512)}`);
        expect(response.status).toBe(404);
        expect(debug).toMatchObject({ paths: {}, errorPaths: {}, request: 1, error: 1 });
    });
});
