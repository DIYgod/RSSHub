import { OpenAPIHono } from '@hono/zod-openapi';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
    delete process.env.COOKIE_API_AUTH;
    vi.resetModules();
});

const createApi = async () => {
    const { handler, route, updateHandler, updateRoute } = await import('@/api/cookies');
    const app = new OpenAPIHono();
    app.openapi(route, handler);
    app.openapi(updateRoute, updateHandler);
    return app;
};

describe('cookie API', () => {
    it('requires HTTP Basic authentication', async () => {
        process.env.COOKIE_API_AUTH = 'dXNlcjpwYXNz';
        const api = await createApi();

        expect((await api.request('/cookies')).status).toBe(401);
        expect((await api.request('/cookies', { headers: { authorization: 'Basic dXNlcjpwYXNz' } })).status).toBe(200);
    });

    it('stores and returns a Netscape cookie jar', async () => {
        process.env.COOKIE_API_AUTH = 'dXNlcjpwYXNz';
        const api = await createApi();
        const jar = '.xiaohongshu.com\tTRUE\t/\tTRUE\t0\tauth\ttoken\n';

        const update = await api.request('/cookies', {
            method: 'PUT',
            headers: { authorization: 'Basic dXNlcjpwYXNz', 'content-type': 'text/plain' },
            body: jar,
        });
        expect(update.status).toBe(204);

        const response = await api.request('/cookies', { headers: { authorization: 'Basic dXNlcjpwYXNz' } });
        expect(await response.text()).toBe(jar);
    });
});
