import type { Browser, BrowserContext, BrowserContextOptions, LaunchOptions, Page } from 'patchright';
import { chromium } from 'patchright';

import { config } from '@/config';
import logger from '@/utils/logger';
import proxy from '@/utils/proxy';
import { connectToConfiguredService } from '@/utils/request-rewriter/public-only';

import { _turnstile } from './turnstile';
import { limitContentLength, limitNavigation } from './utils';

type GotoOptions = Parameters<Page['goto']>[1];

interface ProxyState {
    uri: string;
    urlHandler: URL | null;
}

const configuredProxy: ProxyState | null = proxy.proxyUri ? { uri: proxy.proxyUri, urlHandler: proxy.proxyUrlHandler } : null;
const proxyServerFromUrl = (proxyUrl: URL) => {
    const protocol = proxyUrl.protocol.replace('socks5h:', 'socks5:').replace('socks4a:', 'socks4:');
    return `${protocol}//${proxyUrl.host}`;
};

interface ProxyOptions {
    args: string[];
    proxy?: LaunchOptions['proxy'];
}

const getProxyOptions = (currentProxy: ProxyState | null | undefined): ProxyOptions => {
    if (!currentProxy) {
        return { args: [] };
    }

    if (proxy.proxyIsPAC) {
        return { args: [`--proxy-pac-url=${currentProxy.uri}`] };
    }

    const username = currentProxy.urlHandler?.username;
    const password = currentProxy.urlHandler?.password;
    if (username || password) {
        if (currentProxy.urlHandler!.protocol !== 'http:') {
            logger.warn('SOCKS/HTTPS proxy with authentication is not supported by playwright, continue without proxy');
            return { args: [] };
        }

        return {
            args: [],
            proxy: {
                password: decodeURIComponent(password ?? ''),
                server: proxyServerFromUrl(currentProxy.urlHandler!),
                username: decodeURIComponent(username ?? ''),
            },
        };
    }

    return {
        args: [],
        proxy: {
            server: currentProxy.uri.replace('socks5h://', 'socks5://').replace('socks4a://', 'socks4://').replace(/\/$/, ''),
        },
    };
};

// Patchright already patches playwright's default args (e.g. injects --disable-blink-features=AutomationControlled and strips --enable-automation)
const COMMON_LAUNCH_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--window-position=0,0'];

const getLaunchOptions = (proxyOptions: ProxyOptions): LaunchOptions => ({
    args: [...COMMON_LAUNCH_ARGS, ...proxyOptions.args],
    channel: proxy.proxyIsPAC || !config.chromiumExecutablePath ? 'chromium' : undefined,
    executablePath: config.chromiumExecutablePath || undefined,
    headless: config.playwrightHeadless,
    proxy: proxyOptions.proxy,
});

type BrowserlessLaunchOptions = Pick<LaunchOptions, 'args' | 'headless' | 'proxy'>;
type BrowserlessCdpLaunchOptions = Omit<BrowserlessLaunchOptions, 'proxy'> & { stealth?: boolean };

const toBrowserlessLaunchOptions = (proxyOptions: ProxyOptions): BrowserlessLaunchOptions => ({
    args: [...COMMON_LAUNCH_ARGS, ...proxyOptions.args],
    headless: true,
    proxy: proxyOptions.proxy,
});

// CDP accepts `stealth` but NOT a `proxy` object.
const toBrowserlessCDPLaunchOptions = (proxyOptions: ProxyOptions): BrowserlessCdpLaunchOptions => {
    const args = [...COMMON_LAUNCH_ARGS, ...proxyOptions.args];

    if (proxyOptions.proxy?.username || proxyOptions.proxy?.password) {
        logger.warn('Proxy authentication is not supported over CDP (--proxy-server), continue without proxy');
    } else if (proxyOptions.proxy) {
        args.push(`--proxy-server=${proxyOptions.proxy.server}`);
    }

    return {
        args,
        headless: true,
        stealth: true,
    };
};

// The default user agent names a fixed Chrome version, and some sites turn old versions away. Name the version that runs.
const getUserAgent = (browser: Browser) => {
    const majorVersion = config.isDefaultUA ? browser.version().match(/(\d+)\./)?.[1] : undefined;
    return majorVersion ? config.ua.replace(/Chrome\/\d+/, () => `Chrome/${majorVersion}`) : config.ua;
};

const getContextOptions = (browser: Browser, javaScriptEnabled?: boolean): BrowserContextOptions => ({
    ...(javaScriptEnabled !== undefined && { javaScriptEnabled }),
    userAgent: config.isDefaultUA && !config.playwrightHeadless && !config.playwrightCDPEndpoint && !config.playwrightWSEndpoint ? undefined : getUserAgent(browser),
});

// CDP > WS > local
const launchBrowser = async (proxyOptions: ProxyOptions, javaScriptEnabled?: boolean) => {
    let browser: Browser;
    if (config.playwrightCDPEndpoint) {
        const endpoint = getBrowserlessEndpoint(config.playwrightCDPEndpoint, toBrowserlessCDPLaunchOptions(proxyOptions));
        browser = await connectToConfiguredService(() => chromium.connectOverCDP(endpoint));
    } else if (config.playwrightWSEndpoint) {
        const endpoint = getBrowserlessEndpoint(config.playwrightWSEndpoint, toBrowserlessLaunchOptions(proxyOptions));
        browser = await connectToConfiguredService(() => chromium.connect(endpoint));
    } else {
        browser = await chromium.launch(getLaunchOptions(proxyOptions));
    }
    try {
        const context = await browser.newContext(getContextOptions(browser, javaScriptEnabled));
        context.on('page', limitContentLength);
        context.on('page', limitNavigation);
        context.on('page', _turnstile);
        return { browser, context };
    } catch (error) {
        await browser.close();
        throw error;
    }
};

const getBrowserlessEndpoint = (endpoint: string, launchOptions: BrowserlessLaunchOptions) => {
    const endpointURL = new URL(endpoint);
    endpointURL.searchParams.set('launch', JSON.stringify(launchOptions));
    return endpointURL.href;
};

// upper bound on how long a browser stays open when the caller owns its lifetime
const MAX_CLOSE_TIMEOUT = 300000;

const scheduleClose = (browser: Browser, timeout = 30000) =>
    setTimeout(() => {
        void browser.close();
    }, timeout || MAX_CLOSE_TIMEOUT);

/**
 * @returns Playwright browser context (native `newPage()` shares state across calls)
 */
export default async function outPlaywright() {
    const { browser, context } = await launchBrowser(getProxyOptions(proxy.proxyObj.url_regex === '.*' ? configuredProxy : null));
    scheduleClose(browser);
    return context;
}

// No-op in Node.js environment (used by Worker build via alias)
export const setBrowserBinding = (_binding: any) => {};

/**
 * @returns Playwright page
 */
export const getPlaywrightPage = async (
    url: string,
    instanceOptions: {
        // Set to zero only when the caller always awaits destroy() in finally; the browser is still closed after MAX_CLOSE_TIMEOUT.
        closeTimeout?: number;
        gotoConfig?: GotoOptions;
        noGoto?: boolean;
        javaScriptEnabled?: boolean;
        useConfiguredEndpoint?: boolean;
        onBeforeLoad?: (page: Page, context?: BrowserContext) => Promise<void> | void;
    } = {}
) => {
    if (instanceOptions.useConfiguredEndpoint && !config.playwrightWSEndpoint && !config.playwrightCDPEndpoint) {
        throw new Error('Configure PLAYWRIGHT_WS_ENDPOINT or PLAYWRIGHT_CDP_ENDPOINT to use the remote Playwright browser.');
    }
    let allowProxy = false;
    const proxyRegex = new RegExp(proxy.proxyObj.url_regex);
    let urlHandler: URL | undefined;
    try {
        urlHandler = new URL(url);
    } catch {
        // ignore invalid URLs such as about:blank
    }

    if (proxyRegex.test(url) && url.startsWith('http') && !(urlHandler && urlHandler.host === proxy.proxyUrlHandler?.host)) {
        allowProxy = true;
    }

    const currentProxyState = allowProxy ? configuredProxy : null;
    const proxyOptions = getProxyOptions(currentProxyState);
    const hasProxy = Boolean(proxyOptions.proxy || proxyOptions.args.length);
    const { browser, context } = await launchBrowser(proxyOptions, instanceOptions.javaScriptEnabled);
    const closeTimer = scheduleClose(browser, instanceOptions.closeTimeout);
    const destroy = async () => {
        clearTimeout(closeTimer);
        await browser.close();
    };

    try {
        const page = await context.newPage();

        if (hasProxy) {
            logger.debug(`Proxying request in playwright: ${url}`);
        }

        if (instanceOptions.onBeforeLoad) {
            await instanceOptions.onBeforeLoad(page, context);
        }

        if (!instanceOptions.noGoto) {
            await page.goto(url, instanceOptions.gotoConfig || { waitUntil: 'domcontentloaded' });
        }

        return {
            context,
            destroy,
            page,
        };
    } catch (error) {
        await destroy();
        throw error;
    }
};

export { type Page } from 'patchright';
