import type { RouteHandler } from '@hono/zod-openapi';
import { createRoute, z } from '@hono/zod-openapi';

import { config } from '@/config';
import { getCookieJar, setCookieJar } from '@/utils/cookie-store';

const authorize = (authorization?: string) => config.cookieApiAuth && authorization === `Basic ${config.cookieApiAuth}`;

const route = createRoute({
    method: 'get',
    path: '/cookies',
    description: 'Get the current Netscape-format cookie jar',
    tags: ['Configuration'],
    responses: {
        200: { content: { 'text/plain': { schema: z.string() } }, description: 'Cookie jar' },
        401: { description: 'Authentication required' },
        404: { description: 'Cookie API is disabled' },
    },
});

const updateRoute = createRoute({
    method: 'put',
    path: '/cookies',
    description: 'Replace the current Netscape-format cookie jar',
    tags: ['Configuration'],
    request: { body: { content: { 'text/plain': { schema: z.string() } }, required: true } },
    responses: {
        204: { description: 'Cookie jar updated' },
        400: { description: 'Invalid cookie jar' },
        401: { description: 'Authentication required' },
        404: { description: 'Cookie API is disabled' },
    },
});

const authenticate = (ctx) => {
    if (!config.cookieApiAuth) {
        return ctx.text('Cookie API is disabled', 404);
    }
    if (!authorize(ctx.req.header('authorization'))) {
        return ctx.text('Authentication required', 401, { 'WWW-Authenticate': 'Basic realm="RSSHub cookies"' });
    }
};

const handler: RouteHandler<typeof route> = (ctx) => {
    const response = authenticate(ctx);
    if (response) {
        return response;
    }
    return ctx.text(getCookieJar());
};

const updateHandler: RouteHandler<typeof updateRoute> = async (ctx) => {
    const response = authenticate(ctx);
    if (response) {
        return response;
    }
    try {
        setCookieJar(await ctx.req.text());
    } catch (error) {
        return ctx.text(error instanceof Error ? error.message : 'Invalid cookie jar', 400);
    }
    return ctx.body(null, 204);
};

export { handler, route, updateHandler, updateRoute };
