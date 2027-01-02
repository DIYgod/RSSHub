import type { MiddlewareHandler } from 'hono';

import { countPath, getDebugInfo, setDebugInfo } from '@/utils/debug-info';
import { getMatchedRoutePath } from '@/utils/helpers';

const middleware: MiddlewareHandler = async (ctx, next) => {
    {
        const debug = getDebugInfo();
        countPath(debug.paths, ctx.req.path);
        // Requests that access control refuses do not get here, and the error handler leaves out their paths
        ctx.set('isAccessAllowed', true);

        debug.request++;
        setDebugInfo(debug);
    }

    await next();

    {
        const debug = getDebugInfo();
        const rPath = getMatchedRoutePath(ctx);
        const hasMatchedRoute = rPath !== '/*';
        const routeCount = debug.routes[rPath];
        if (!routeCount && hasMatchedRoute) {
            debug.routes[rPath] = 0;
        }
        hasMatchedRoute && debug.routes[rPath]++;

        if (ctx.res.headers.get('RSSHub-Cache-Status')) {
            debug.hitCache++;
        }

        if (ctx.res.status === 304) {
            debug.etag++;
        }
        setDebugInfo(debug);
    }
};

export default middleware;
