import { Hono } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { md5 } from '@/utils/hash';

const envKeys = ['DEBUG_INFO', 'ACCESS_KEY', 'DISALLOW_ROBOT', 'NODE_NAME', 'CACHE_EXPIRE', 'HEROKU_SLUG_COMMIT'] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
    for (const key of envKeys) {
        if (originalEnv[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = originalEnv[key];
        }
    }
    vi.resetModules();
});

const debugData = {
    hitCache: 2,
    request: 10,
    etag: 3,
    error: 1,
    routes: {
        '/foo': 5,
        '/bar': 2,
    },
    paths: {
        '/foo?x=1': 4,
        '/bar?x=2': 1,
    },
    errorRoutes: {
        '/error': 2,
        '/fail': 1,
    },
    errorPaths: {
        '/error?x=1': 1,
        '/fail?x=2': 1,
    },
};

const setupEnv = async (env: { debugInfo?: string; accessKey?: string }) => {
    vi.resetModules();
    if (env.debugInfo === undefined) {
        delete process.env.DEBUG_INFO;
    } else {
        process.env.DEBUG_INFO = env.debugInfo;
    }
    if (env.accessKey === undefined) {
        delete process.env.ACCESS_KEY;
    } else {
        process.env.ACCESS_KEY = env.accessKey;
    }
    process.env.DISALLOW_ROBOT = 'true';
    process.env.NODE_NAME = 'TestNode';
    process.env.CACHE_EXPIRE = '120';
    process.env.HEROKU_SLUG_COMMIT = 'abc123';

    const { setDebugInfo } = await import('@/utils/debug-info');
    setDebugInfo(structuredClone(debugData));
};

const renderIndex = async (debugInfo: string | undefined, showPaths?: boolean) => {
    await setupEnv({ debugInfo });
    const { default: Index } = await import('@/views/index');

    return renderToString(<Index debugQuery="secret" showPaths={showPaths} />);
};

const requestIndex = async (env: { debugInfo?: string; accessKey?: string }, query = '') => {
    await setupEnv(env);
    const { default: handler } = await import('@/routes/index');
    const app = new Hono();
    app.get('/', handler);

    const response = await app.request(`/${query}`);
    return response.text();
};

describe('Index view', () => {
    it('shows debug info when enabled', async () => {
        const html = await renderIndex('secret');

        expect(html).toContain('Debug Info');
        expect(html).toContain('TestNode');
        expect(html).toContain('abc123');
        expect(html).toContain('5 /foo');
        expect(html).toContain('2 /error');
    });

    it('hides debug info when disabled', async () => {
        const html = await renderIndex('false');

        expect(html).not.toContain('Debug Info');
    });

    it('hides full request paths by default', async () => {
        const html = await renderIndex('true');

        expect(html).toContain('Hot Routes');
        expect(html).toContain('Hot Error Routes');
        expect(html).not.toContain('Hot Paths');
        expect(html).not.toContain('Hot Error Paths');
        expect(html).not.toContain('/foo?x=1');
        expect(html).not.toContain('/error?x=1');
    });

    it('shows full request paths when allowed', async () => {
        const html = await renderIndex('true', true);

        expect(html).toContain('Hot Paths');
        expect(html).toContain('Hot Error Paths');
        expect(html).toContain('/foo?x=1');
        expect(html).toContain('/error?x=1');
    });
});

describe('Index handler', () => {
    it('hides full request paths with the default debug setting', async () => {
        const html = await requestIndex({});

        expect(html).toContain('Hot Routes');
        expect(html).not.toContain('/foo?x=1');
    });

    it('hides full request paths when no access key is configured', async () => {
        const html = await requestIndex({ debugInfo: 'true' }, '?key=anything');

        expect(html).not.toContain('/foo?x=1');
    });

    it('shows full request paths with the configured debug secret', async () => {
        expect(await requestIndex({ debugInfo: 'secret' }, '?debug=secret')).toContain('/foo?x=1');
        expect(await requestIndex({ debugInfo: 'secret' }, '?debug=wrong')).not.toContain('Debug Info');
    });

    it('does not treat the literal debug values as a secret', async () => {
        expect(await requestIndex({ debugInfo: 'true' }, '?debug=true')).not.toContain('/foo?x=1');
    });

    it('shows full request paths only with a valid access credential', async () => {
        const key = 'test-access-key';

        expect(await requestIndex({ accessKey: key })).not.toContain('/foo?x=1');
        expect(await requestIndex({ accessKey: key }, '?key=wrong')).not.toContain('/foo?x=1');
        expect(await requestIndex({ accessKey: key }, `?key=${key}`)).toContain('/foo?x=1');
        expect(await requestIndex({ accessKey: key }, `?code=${md5('/' + key)}`)).toContain('/foo?x=1');
    });
});
