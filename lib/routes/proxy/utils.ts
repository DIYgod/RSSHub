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
const blockedIPv6Prefixes = [/^::/i, /^f[cd]/i, /^fe[89ab]/i, /^2001:db8/i];

function isBlockedIPv4(host: string): boolean {
    return blockedIPv4Prefixes.some((prefix) => prefix.test(host));
}

function isBlockedIP(host: string): boolean {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
        return isBlockedIPv4(host);
    }
    if (host.includes(':')) {
        return blockedIPv6Prefixes.some((prefix) => prefix.test(host));
    }
    // Some resolvers accept a bare integer as an IPv4 address, e.g. 2130706433 -> 127.0.0.1.
    if (/^\d+$/.test(host)) {
        const value = Number(host);
        if (value <= 0xffffffff) {
            const dotted = [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join('.');
            return isBlockedIPv4(dotted);
        }
    }
    return false;
}

/**
 * The path parameter carries the target URL, while the RSSHub request's own
 * query string belongs to that target (the target's `?` cannot survive as a
 * path segment). Reassemble the two before parsing.
 */
export function resolveTargetUrl(pathUrl: string, search: string): URL {
    const raw = pathUrl.includes('?') ? pathUrl : pathUrl + search;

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

    const host = target.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (blockedHostnames.has(host) || blockedHostnameSuffixes.some((suffix) => host.endsWith(suffix))) {
        throw new Error('proxy: local hostnames are not allowed');
    }
    if (isBlockedIP(host)) {
        throw new Error('proxy: private or reserved IP addresses are not allowed');
    }

    return target;
}
