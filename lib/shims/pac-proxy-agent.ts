// Shim for pac-proxy-agent in Cloudflare Workers.
export class PacProxyAgent {
    constructor() {
        throw new Error('PAC proxies (PAC_URI or PAC_SCRIPT) are not supported on Cloudflare Workers');
    }
}
