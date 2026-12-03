const blockedHostnames = new Set(['localhost', 'local', 'internal']);
const blockedHostnameSuffixes = ['.localhost', '.local', '.internal', '.home.arpa', '.onion'];

const blockedIPv4Prefixes = [
    /^0\./,
    /^10\./,
    /^127\./,
    /^169\.254\./,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^192\.168\./,
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
    /^192\.0\.0\./,
    /^192\.0\.2\./,
    /^198\.(18|19)\./,
    /^198\.51\.100\./,
    /^203\.0\.113\./,
    /^22[4-9]\./,
    /^2[3-5]\d\./,
];

// Anything starting with :: is loopback, unspecified, IPv4-mapped or otherwise special-purpose.
const blockedIPv6Prefixes = [/^::/, /^f[cd]/i, /^fe[89ab]/i, /^2001:db8/i];

function isBlockedIPv4(host: string): boolean {
    return blockedIPv4Prefixes.some((prefix) => prefix.test(host));
}

function isBlockedIP(host: string): boolean {
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
        return isBlockedIPv4(host);
    }
    if (host.includes(':')) {
        return blockedIPv6Prefixes.some((prefix) => prefix.test(host));
    }
    // Some resolvers accept a bare integer as an IPv4 address, e.g. 2130706433 -> 127.0.0.1.
    if (/^\d+$/.test(host)) {
        const value = Number(host);
        if (value <= 0xff_ff_ff_ff) {
            const dotted = [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join('.');
            return isBlockedIPv4(dotted);
        }
    }
    return false;
}

/**
 * The target URL is supplied as the `url` query parameter, already decoded by
 * Hono, so its own `?category=tech` stays intact and can never be confused
 * with RSSHub's parameters. `search` is kept as a fallback for callers that
 * pass a bare path URL.
 */
export function resolveTargetUrl(rawUrl: string, search = ''): URL {
    const raw = rawUrl.includes('?') ? rawUrl : rawUrl + search;

    let target: URL;
    try {
        target = new URL(raw);
    } catch {
        throw new Error('proxy: invalid target URL');
    }

    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        throw new Error('proxy: only http and https targets are supported');
    }
    if (target.username || target.password) {
        throw new Error('proxy: credentials in the target URL are not supported');
    }

    const host = target.hostname.replaceAll(/^\[|\]$/g, '').toLowerCase();
    if (blockedHostnames.has(host) || blockedHostnameSuffixes.some((suffix) => host.endsWith(suffix))) {
        throw new Error('proxy: local hostnames are not allowed');
    }
    if (isBlockedIP(host)) {
        throw new Error('proxy: private or reserved IP addresses are not allowed');
    }

    return target;
}

type UnknownRecord = Record<string, unknown>;

interface ContentCandidate {
    content?: string | null;
    summary?: string | null;
    contentSnippet?: string | null;
    'content:encoded'?: string | null;
}

/**
 * Many feeds (WordPress in particular) put only an excerpt in <description>,
 * which rss-parser exposes as `content`, and the full text in
 * <content:encoded>, which requires a custom field declaration. Prefer the
 * longer of the two so full-text feeds survive the round trip.
 */
export function extractFullContent(item: ContentCandidate): string | undefined {
    const candidates = [item['content:encoded'], item.content, item.summary, item.contentSnippet].filter((value): value is string => typeof value === 'string' && value.length > 0);
    let longest: string | undefined;
    for (const candidate of candidates) {
        if (!longest || candidate.length > longest.length) {
            longest = candidate;
        }
    }
    return longest;
}

/** rss-parser returns custom fields in several shapes depending on the feed. */
export function extractImageUrl(value: unknown): string | undefined {
    if (typeof value === 'string') {
        return value;
    }
    if (Array.isArray(value)) {
        return extractImageUrl(value[0]);
    }
    if (value && typeof value === 'object') {
        const obj = value as UnknownRecord;
        for (const key of ['url', 'href']) {
            if (typeof obj[key] === 'string') {
                return obj[key];
            }
        }
        if (obj.$ && typeof obj.$ === 'object') {
            const attrs = obj.$ as UnknownRecord;
            for (const key of ['url', 'href']) {
                if (typeof attrs[key] === 'string') {
                    return attrs[key];
                }
            }
        }
    }
    return undefined;
}
