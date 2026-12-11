import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Context } from 'hono';
import { matchedRoutes } from 'hono/route';
import { stringifyQuery } from 'ufo';

export const getRouteNameFromPath = (path: string) => {
    const p = path.split('/').filter(Boolean);
    if (p.length > 0) {
        return p[0];
    }
    return null;
};

export const getMatchedRoutePath = (ctx: Context): string => matchedRoutes(ctx).find((route) => route.method !== 'ALL')?.path ?? '/*';

export const getPath = (request: Request): string => {
    // Optimized: RegExp is faster than indexOf() + slice()
    const match = request.url.match(/^https?:\/\/[^/]+(\/[^?]*)/);
    return match ? match[1] : '';
};

const humanize = (times: string[]) => {
    const [delimiter, separator] = [',', '.'];
    const orderTimes = times.map((v) => v.replaceAll(/(\d)(?=(\d{3})+(?!\d))/g, (_match, p1) => p1 + delimiter));
    return orderTimes.join(separator);
};

export const time = (start: number) => {
    const delta = performance.now() - start;
    return humanize([delta < 1000 ? Math.round(delta) + 'ms' : Math.round(delta / 1000) + 's']);
};

export const getCurrentPath = (metaUrl: string) => {
    const __filename = path.join(fileURLToPath(metaUrl));
    return path.dirname(__filename);
};

function isPureObject(o: any) {
    return Object.prototype.toString.call(o) === '[object Object]';
}

export function getSearchParamsString(searchParams: any) {
    const searchParamsString = isPureObject(searchParams) ? stringifyQuery(searchParams) : null;
    return searchParamsString ?? new URLSearchParams(searchParams).toString();
}
