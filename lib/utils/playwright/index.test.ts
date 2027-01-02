import type { Browser, BrowserContext } from 'patchright';
import { afterEach, describe, expect, it, vi } from 'vitest';

import wait from '@/utils/wait';

const connect = vi.fn<(endpoint: string) => Promise<Browser>>();
const connectOverCDP = vi.fn<(endpoint: string) => Promise<Browser>>();
const launch = vi.fn();

let mockPage: any;
let mockContext: any;
let mockBrowser: any;

const createBrowserMocks = () => {
    mockPage = {
        context: vi.fn(),
        goto: vi.fn(),
        on: vi.fn(),
        setExtraHTTPHeaders: vi.fn(),
    };

    mockContext = {
        addCookies: vi.fn(),
        close: vi.fn(() => Promise.resolve()),
        cookies: vi.fn(),
        newPage: vi.fn(() => Promise.resolve(mockPage)),
        on: vi.fn(),
    };

    mockBrowser = {
        close: vi.fn(),
        newContext: vi.fn(() => Promise.resolve(mockContext)),
        version: vi.fn(() => '161.0.8219.4'),
    };
};

interface ProxyMock {
    proxyIsPAC: boolean;
    proxyUri?: string;
    proxyObj: { url_regex: string };
    proxyUrlHandler: URL;
}

const proxyMock: ProxyMock = {
    proxyIsPAC: false,
    proxyObj: { url_regex: '.*' },
    proxyUrlHandler: new URL('http://proxy.local'),
};

createBrowserMocks();

const loadPlaywright = async () => {
    vi.resetModules();
    vi.doMock('dotenv/config', () => ({}));
    vi.doMock('patchright', () => ({
        chromium: {
            connect,
            connectOverCDP,
            launch,
        },
    }));
    vi.doMock('@/utils/proxy', () => ({
        default: proxyMock,
    }));
    const mod = await import('@/utils/playwright');
    return mod.getPlaywrightPage;
};

const resetMocks = () => {
    createBrowserMocks();
    connect.mockReset();
    connectOverCDP.mockReset();
    launch.mockReset();
    proxyMock.proxyIsPAC = false;
    proxyMock.proxyUri = undefined;
    delete process.env.PLAYWRIGHT_WS_ENDPOINT;
    delete process.env.PUPPETEER_WS_ENDPOINT;
    delete process.env.PLAYWRIGHT_CDP_ENDPOINT;
};

const initialProxyEnv = Object.fromEntries(['PROXY_URI', 'PROXY_PROTOCOL', 'PROXY_HOST', 'PROXY_PORT', 'PROXY_AUTH', 'PROXY_URL_REGEX'].map((key) => [key, process.env[key]]));

let context: BrowserContext | null = null;

afterEach(async () => {
    if (context) {
        await context.close();
        context = null;
    }

    for (const [key, value] of Object.entries(initialProxyEnv)) {
        if (value === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = value;
        }
    }

    vi.doUnmock('dotenv/config');
    vi.doUnmock('patchright');
    vi.doUnmock('@/utils/proxy');

    vi.resetModules();
});

describe('playwright', () => {
    it('playwright run', async () => {
        const { default: playwright } = await import('./index');
        context = await playwright();
        const browser = context.browser();
        const page = await context.newPage();
        await page.goto('https://www.google.com', {
            waitUntil: 'domcontentloaded',
        });

        const html = await page.evaluate(() => document.body.getHTML());
        expect(html.length).toBeGreaterThan(0);

        expect(browser?.isConnected()).toBe(true);
        await browser?.close();
        expect(browser?.isConnected()).toBe(false);
    }, 30000);

    it('getPlaywrightPage', async () => {
        const { getPlaywrightPage } = await import('./index');
        const playwright = await getPlaywrightPage('https://www.google.com');
        const page = playwright.page;
        context = playwright.context;
        const browser = context.browser();
        const startTime = performance.now();

        const html = await page.evaluate(() => document.body.getHTML());
        expect(html.length).toBeGreaterThan(0);

        expect(browser?.isConnected()).toBe(true);
        const sleepTime = 31 * 1000 - (performance.now() - startTime);
        if (sleepTime > 0) {
            await wait(sleepTime);
        }
        expect(browser?.isConnected()).toBe(false);
        context = null;
    }, 45000);

    it('limits the length of page.content()', async () => {
        const { default: playwright } = await import('./index');
        context = await playwright();
        const page = await context.newPage();

        await page.setContent('<p>small</p>');
        expect(await page.content()).toContain('<p>small</p>');

        await page.evaluate(() => document.body.append('x'.repeat(5 * 1024 * 1024)));
        await expect(page.content()).rejects.toThrow('too large to parse');
    }, 10000);
});

describe('getPlaywrightPage (mocked)', () => {
    it('connects via ws endpoint and runs onBeforeLoad', async () => {
        vi.useFakeTimers();
        try {
            resetMocks();
            connect.mockResolvedValue(mockBrowser);
            connectOverCDP.mockResolvedValue(mockBrowser);
            launch.mockResolvedValue(mockBrowser);
            mockPage.goto.mockResolvedValue(undefined);
            mockBrowser.close.mockResolvedValue(undefined);
            process.env.PLAYWRIGHT_WS_ENDPOINT = 'ws://localhost:3000/?token=abc';

            const getPlaywrightPage = await loadPlaywright();
            const onBeforeLoad = vi.fn();
            const browserClose = mockBrowser.close;
            const result = await getPlaywrightPage('https://example.com', {
                noGoto: true,
                onBeforeLoad,
            });

            const endpoint = connect.mock.calls[0][0];
            expect(connectOverCDP).not.toHaveBeenCalled();
            expect(endpoint).toContain('launch=');
            expect(endpoint).not.toContain('launch-options=');
            const launchOptions = JSON.parse(new URL(endpoint).searchParams.get('launch') || '{}');
            expect(launchOptions.args).not.toContainEqual(expect.stringContaining('--user-agent='));
            expect(launchOptions.executablePath).toBeUndefined();
            expect(launchOptions.ignoreHTTPSErrors).toBeUndefined();
            expect(launchOptions.stealth).toBeUndefined();
            expect(launchOptions.headless).toBe(true);
            expect(onBeforeLoad).toHaveBeenCalled();

            await result.destroy();
            expect(browserClose).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(30000);
            expect(browserClose).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it.each([
        { name: 'keeps the user agent of a local browser with a window', endpoint: undefined, userAgent: undefined },
        { name: 'sets a user agent on a remote browser, which is always headless', endpoint: 'ws://localhost:3000/?token=abc', userAgent: expect.any(String) },
    ])('$name', async ({ endpoint, userAgent }) => {
        resetMocks();
        connect.mockResolvedValue(mockBrowser);
        launch.mockResolvedValue(mockBrowser);
        if (endpoint) {
            process.env.PLAYWRIGHT_WS_ENDPOINT = endpoint;
        }
        process.env.PLAYWRIGHT_HEADLESS = 'false';
        try {
            const getPlaywrightPage = await loadPlaywright();
            const result = await getPlaywrightPage('https://example.com', { noGoto: true });
            const launchOptions = endpoint ? JSON.parse(new URL(connect.mock.calls[0][0]).searchParams.get('launch')!) : launch.mock.calls[0][0];
            expect(launchOptions.headless).toBe(Boolean(endpoint));
            expect(mockBrowser.newContext.mock.calls[0][0].userAgent).toEqual(userAgent);
            await result.destroy();
        } finally {
            delete process.env.PLAYWRIGHT_HEADLESS;
        }
    });

    it('overrides an existing ws endpoint launch param, dropping invalid keys like stealth', async () => {
        resetMocks();
        connect.mockResolvedValue(mockBrowser);
        launch.mockResolvedValue(mockBrowser);
        mockPage.goto.mockResolvedValue(undefined);
        mockBrowser.close.mockResolvedValue(undefined);
        process.env.PLAYWRIGHT_WS_ENDPOINT = `ws://localhost:3000/?token=abc&launch=${encodeURIComponent(JSON.stringify({ stealth: true }))}`;

        const getPlaywrightPage = await loadPlaywright();
        const result = await getPlaywrightPage('https://example.com', { noGoto: true, useConfiguredEndpoint: true });

        const endpoint = connect.mock.calls[0][0];
        const launchOptions = JSON.parse(new URL(endpoint).searchParams.get('launch') || '{}');
        expect(launchOptions.stealth).toBeUndefined();
        expect(launchOptions.headless).toBe(true);
        expect(Array.isArray(launchOptions.args)).toBe(true);

        await result.destroy();
    });

    // Playwright WS uses `proxy` object (w/auth), while CDP uses `--proxy-server` (w/o auth).
    it.each([
        {
            name: 'WS route sends an unauthenticated proxy as a Playwright proxy object',
            route: 'ws',
            endpointVar: 'PLAYWRIGHT_WS_ENDPOINT',
            endpoint: 'ws://localhost:3000/?token=abc',
            proxyUri: 'http://proxy.local:8080',
            assertLaunch: (lo: any) => {
                expect(lo.proxy).toEqual({ server: 'http://proxy.local:8080' });
                expect(lo.args).not.toContainEqual(expect.stringContaining('--proxy-server='));
            },
        },
        {
            name: 'WS route sends an authenticated http proxy with credentials',
            route: 'ws',
            endpointVar: 'PLAYWRIGHT_WS_ENDPOINT',
            endpoint: 'ws://localhost:3000/?token=abc',
            proxyUri: 'http://user:pass@proxy.local:8080',
            assertLaunch: (lo: any) => {
                expect(lo.proxy).toEqual({ server: 'http://proxy.local:8080', username: 'user', password: 'pass' });
            },
        },
        {
            name: 'CDP route sends an unauthenticated proxy via the --proxy-server arg',
            route: 'cdp',
            endpointVar: 'PLAYWRIGHT_CDP_ENDPOINT',
            endpoint: 'ws://localhost:3000/chromium?token=abc',
            proxyUri: 'http://proxy.local:8080',
            assertLaunch: (lo: any) => {
                expect(lo.proxy).toBeUndefined();
                expect(lo.args).toContain('--proxy-server=http://proxy.local:8080');
                expect(lo.stealth).toBe(true);
            },
        },
        {
            name: 'CDP route skips an authenticated proxy (--proxy-server cannot carry credentials)',
            route: 'cdp',
            endpointVar: 'PLAYWRIGHT_CDP_ENDPOINT',
            endpoint: 'ws://localhost:3000/chromium?token=abc',
            proxyUri: 'http://user:pass@proxy.local:8080',
            assertLaunch: (lo: any) => {
                expect(lo.proxy).toBeUndefined();
                expect(lo.args).not.toContainEqual(expect.stringContaining('--proxy-server='));
            },
        },
    ])('$name', async ({ route, endpointVar, endpoint, proxyUri, assertLaunch }) => {
        resetMocks();
        connect.mockResolvedValue(mockBrowser);
        connectOverCDP.mockResolvedValue(mockBrowser);
        launch.mockResolvedValue(mockBrowser);
        mockPage.goto.mockResolvedValue(undefined);
        mockBrowser.close.mockResolvedValue(undefined);
        process.env[endpointVar] = endpoint;
        proxyMock.proxyUri = proxyUri;
        proxyMock.proxyUrlHandler = new URL(proxyUri);

        const getPlaywrightPage = await loadPlaywright();
        const result = await getPlaywrightPage('https://example.com', { noGoto: true, useConfiguredEndpoint: true });

        const connectMock = route === 'cdp' ? connectOverCDP : connect;
        const endpointUrl = connectMock.mock.calls[0][0];
        const launchOptions = JSON.parse(new URL(endpointUrl).searchParams.get('launch') || '{}');
        assertLaunch(launchOptions);

        await result.destroy();
    });

    it.each([
        { name: 'local launch', route: 'local', endpointVar: undefined, endpoint: undefined },
        { name: 'CDP route', route: 'cdp', endpointVar: 'PLAYWRIGHT_CDP_ENDPOINT', endpoint: 'ws://localhost:3000/chromium?token=abc' },
    ])('passes a PAC url with --proxy-pac-url instead of a proxy server ($name)', async ({ route, endpointVar, endpoint }) => {
        resetMocks();
        connectOverCDP.mockResolvedValue(mockBrowser);
        launch.mockResolvedValue(mockBrowser);
        mockPage.goto.mockResolvedValue(undefined);
        mockBrowser.close.mockResolvedValue(undefined);
        if (endpointVar && endpoint) {
            process.env[endpointVar] = endpoint;
        }
        const pacUri = 'http://pac.local/proxy.pac';
        proxyMock.proxyIsPAC = true;
        proxyMock.proxyUri = pacUri;
        proxyMock.proxyUrlHandler = new URL(pacUri);

        const getPlaywrightPage = await loadPlaywright();
        const result = await getPlaywrightPage('https://example.com', { noGoto: true });

        const launchOptions = route === 'cdp' ? JSON.parse(new URL(connectOverCDP.mock.calls[0][0]).searchParams.get('launch') || '{}') : launch.mock.calls[0][0];
        expect(launchOptions.proxy).toBeUndefined();
        expect(launchOptions.args).toContain(`--proxy-pac-url=${pacUri}`);
        expect(launchOptions.args).not.toContainEqual(expect.stringContaining('--proxy-server='));
        if (route === 'local') {
            expect(launchOptions.channel).toBe('chromium');
        }

        await result.destroy();
    });

    it('connects via connectOverCDP with stealth, taking priority over the WS endpoint when both are set', async () => {
        resetMocks();
        connect.mockResolvedValue(mockBrowser);
        connectOverCDP.mockResolvedValue(mockBrowser);
        launch.mockResolvedValue(mockBrowser);
        mockPage.goto.mockResolvedValue(undefined);
        mockBrowser.close.mockResolvedValue(undefined);
        process.env.PLAYWRIGHT_WS_ENDPOINT = 'ws://localhost:3000/chromium/playwright?token=abc';
        process.env.PLAYWRIGHT_CDP_ENDPOINT = 'ws://localhost:3000/chromium?token=abc';

        const getPlaywrightPage = await loadPlaywright();
        const result = await getPlaywrightPage('https://example.com', { noGoto: true, useConfiguredEndpoint: true });

        expect(connectOverCDP).toHaveBeenCalled();
        expect(connect).not.toHaveBeenCalled();
        expect(launch).not.toHaveBeenCalled();
        const endpoint = connectOverCDP.mock.calls[0][0];
        const launchOptions = JSON.parse(new URL(endpoint).searchParams.get('launch') || '{}');
        expect(launchOptions.stealth).toBe(true);
        expect(launchOptions.headless).toBe(true);

        await result.destroy();
    });

    it('does override the default HeadlessChrome user agent', async () => {
        resetMocks();
        launch.mockResolvedValue(mockBrowser);
        mockPage.goto.mockResolvedValue(undefined);

        const getPlaywrightPage = await loadPlaywright();
        await getPlaywrightPage('https://example.com');

        const userAgentArg = expect.stringContaining('--user-agent=');
        expect(launch).toHaveBeenCalledWith(
            expect.objectContaining({
                args: expect.not.arrayContaining([userAgentArg]),
            })
        );
        expect(mockBrowser.newContext).toHaveBeenCalledWith(
            expect.objectContaining({
                userAgent: expect.any(String),
            })
        );
        const contextOptions = mockBrowser.newContext.mock.calls[0][0];
        expect(contextOptions.userAgent).not.toMatch(/HeadlessChrome/i);
    });

    it('names the Chrome version that runs, unless UA is set', async () => {
        resetMocks();
        launch.mockResolvedValue(mockBrowser);

        const withDefault = await loadPlaywright();
        await withDefault('https://example.com', { noGoto: true });
        expect(mockBrowser.newContext.mock.calls[0][0].userAgent).toContain(' Chrome/161.0.0.0 ');

        vi.stubEnv('UA', 'Custom Chrome/100.0.0.0');
        try {
            const withCustom = await loadPlaywright();
            await withCustom('https://example.com', { noGoto: true });
            expect(mockBrowser.newContext.mock.calls[1][0].userAgent).toBe('Custom Chrome/100.0.0.0');
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('keeps certificate validation enabled for a local browser', async () => {
        resetMocks();
        launch.mockResolvedValue(mockBrowser);
        mockBrowser.close.mockResolvedValue(undefined);

        const getPlaywrightPage = await loadPlaywright();
        await getPlaywrightPage('https://example.com', { noGoto: true });
        const certificateArg = expect.stringContaining('--ignore-certificate-errors');
        expect(launch).toHaveBeenCalledWith(expect.objectContaining({ args: expect.not.arrayContaining([certificateArg]) }));
        expect(mockBrowser.newContext.mock.calls[0][0].ignoreHTTPSErrors).toBeUndefined();
    });

    it.each([
        ['PLAYWRIGHT_WS_ENDPOINT', connect],
        ['PLAYWRIGHT_CDP_ENDPOINT', connectOverCDP],
    ] as const)('keeps certificate validation enabled with %s', async (endpointVar, connector) => {
        resetMocks();
        connect.mockResolvedValue(mockBrowser);
        connectOverCDP.mockResolvedValue(mockBrowser);
        mockBrowser.close.mockResolvedValue(undefined);
        process.env[endpointVar] = 'ws://localhost:3000/?token=abc';

        const getPlaywrightPage = await loadPlaywright();
        await getPlaywrightPage('https://example.com', { noGoto: true, useConfiguredEndpoint: true });

        const launchOptions = JSON.parse(new URL(connector.mock.calls[0][0]).searchParams.get('launch') || '{}');
        expect(launchOptions.args ?? []).not.toContainEqual(expect.stringContaining('--ignore-certificate-errors'));
        expect(launchOptions.ignoreHTTPSErrors).toBeUndefined();
        expect(mockBrowser.newContext.mock.calls[0][0].ignoreHTTPSErrors).toBeUndefined();
    });

    it('supports extending the browser auto close timeout', async () => {
        vi.useFakeTimers();
        try {
            resetMocks();
            launch.mockResolvedValue(mockBrowser);
            mockBrowser.close.mockResolvedValue(undefined);
            mockPage.goto.mockResolvedValue(undefined);

            const getPlaywrightPage = await loadPlaywright();
            const close = mockBrowser.close;
            await getPlaywrightPage('https://example.com', {
                closeTimeout: 90000,
                noGoto: true,
            });

            await vi.advanceTimersByTimeAsync(89999);
            expect(close).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            expect(close).toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it('still closes a browser whose caller owns the lifetime but never reaches destroy', async () => {
        vi.useFakeTimers();
        try {
            resetMocks();
            launch.mockResolvedValue(mockBrowser);
            mockBrowser.close.mockResolvedValue(undefined);

            const getPlaywrightPage = await loadPlaywright();
            const close = mockBrowser.close;
            await getPlaywrightPage('https://example.com', {
                closeTimeout: 0,
                noGoto: true,
            });

            await vi.advanceTimersByTimeAsync(299999);
            expect(close).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            expect(close).toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
});
