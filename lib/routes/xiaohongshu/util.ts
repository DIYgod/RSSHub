import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import { escapeText } from 'entities';

import { config } from '@/config';
import CaptchaError from '@/errors/types/captcha';
import cache from '@/utils/cache';
import { evaluateScriptData } from '@/utils/evaluate-script';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import type { Page } from '@/utils/playwright';
import { getPlaywrightPage } from '@/utils/playwright';
import { parseDate } from '@/utils/time';

// Common headers for requests
const getHeaders = (cookie?: string) => ({
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'Accept-Encoding': 'gzip, deflate, br',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    Host: 'www.xiaohongshu.com',
    Pragma: 'no-cache',
    'Sec-Ch-Ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    ...(cookie && { Cookie: cookie }),
});

// Fetch HTML through proxy when configured
async function fetchWithProxy(url: string, cookie?: string): Promise<string> {
    const proxy = config.xiaohongshu.proxy;
    if (proxy) {
        const proxyUrl = `${proxy}?url=${encodeURIComponent(url)}`;
        logger.http(`Requesting ${url} via proxy`);
        return await ofetch(proxyUrl, { parseResponse: (txt) => txt });
    }
    logger.http(`Requesting ${url}`);
    return await ofetch(url, {
        headers: getHeaders(cookie),
    });
}

const unwrap = (value) => value?._rawValue || value;

async function readUser($: CheerioAPI, url: string) {
    const state = await extractState($, '__INITIAL_STATE__', url);
    const userPageData = unwrap(state.user?.userPageData);
    const notes = unwrap(state.user?.notes);
    if (!userPageData?.basicInfo || !Array.isArray(notes)) {
        const result = userPageData?.result ? `: ${JSON.stringify(userPageData.result)}` : ', as for accounts that do not exist and on its login page';
        throw new Error(`Xiaohongshu returned no user data for ${url}${result}`);
    }
    return { userPageData, notes };
}

// Notes are part of the document. Only the collection tab needs the scripts of the page and their requests.
const allowedResourceTypes = {
    notes: new Set(['document']),
    collect: new Set(['document', 'script', 'xhr', 'fetch', 'other']),
};

// The pages open within a few seconds. Give up early on one that does not, because other routes wait for the same browsers.
const gotoConfig = { waitUntil: 'domcontentloaded', timeout: 15000 } as const;

async function assertNotBlocked(page: Page, url: string) {
    const { pathname } = new URL(page.url());
    if (pathname.includes('captcha') || (await page.$('.fe-verify-box'))) {
        throw new CaptchaError('小红书风控校验，请稍后再试');
    }
    if (pathname.startsWith('/login')) {
        throw new Error(`Xiaohongshu sent the browser to its login page instead of ${url}. It does this to browsers whose user agent is out of date, so check UA if it is set.`);
    }
}

async function getCollect(page: Page) {
    // The author hides the collection
    if (await page.$('.lock-icon')) {
        return '';
    }
    try {
        const [response] = await Promise.all([
            page.waitForResponse((res) => res.url().includes('/api/sns/web/v2/note/collect/page') && res.request().method() === 'GET', { timeout: 5000 }),
            page.click('div.reds-tab-item:nth-child(2)', { timeout: 3000 }),
        ]);
        return await response.json();
    } catch (error) {
        const reason = (await page.$('.xhs-login-modal')) ? 'it asks for a login first' : 'the collection tab did not load';
        throw new Error(`Xiaohongshu did not show the collection of this user: ${reason}`, { cause: error });
    }
}

const getUser = (url: string, category: 'notes' | 'collect', cache) =>
    cache.tryGet(
        `${url}:${category}`,
        async () => {
            // Use proxy if configured
            if (config.xiaohongshu.proxy) {
                if (category === 'collect') {
                    throw new Error('Collections of Xiaohongshu cannot be read through XIAOHONGSHU_PROXY, only with a browser');
                }
                const res = await fetchWithProxy(url);
                const user = await readUser(load(res), url);
                return { ...user, collect: '' };
            }

            // Use Playwright
            const { page, destroy } = await getPlaywrightPage(url, {
                gotoConfig,
                onBeforeLoad: async (page) => {
                    await page.route('**/*', (route) => (allowedResourceTypes[category].has(route.request().resourceType()) ? route.continue() : route.abort()));
                },
            });
            try {
                logger.http(`Requesting ${url}`);
                await assertNotBlocked(page, url);
                if (category === 'collect') {
                    try {
                        await page.waitForSelector('div.reds-tab-item:nth-child(2), .fe-verify-box', { timeout: 3000 });
                    } catch {
                        // getCollect reports a missing tab
                    }
                    await assertNotBlocked(page, url);
                }

                const content = await page.content();
                const user = await readUser(load(content), url);
                return { ...user, collect: category === 'collect' ? await getCollect(page) : '' };
            } finally {
                await destroy();
            }
        },
        config.cache.routeExpire,
        false
    );

const getBoard = (url, cache) =>
    cache.tryGet(
        url,
        async () => {
            // Use proxy if configured
            if (config.xiaohongshu.proxy) {
                const res = await fetchWithProxy(url);
                return readBoard(load(res), url);
            }

            // Use Playwright
            const { page, destroy } = await getPlaywrightPage(url, {
                gotoConfig,
                onBeforeLoad: async (page) => {
                    await page.route('**/*', (route) => (route.request().resourceType() === 'document' ? route.continue() : route.abort()));
                },
            });
            try {
                logger.http(`Requesting ${url}`);
                await assertNotBlocked(page, url);
                const content = await page.content();
                return await readBoard(load(content), url);
            } finally {
                await destroy();
            }
        },
        config.cache.routeExpire,
        false
    );

async function readBoard($: CheerioAPI, url: string) {
    if (findStateScript($, '__INITIAL_SSR_STATE__')) {
        const state = await extractState($, '__INITIAL_SSR_STATE__', url);
        return state.Main;
    }
    const { board } = await extractState($, '__INITIAL_STATE__', url);
    const reason = board?.errorInfo?.message ?? 'the page has a format that this route does not know';
    throw new Error(`Xiaohongshu did not return the board ${url}: ${reason}`);
}

async function renderNotesFulltext(notes, urlPrex, displayLivePhoto) {
    const data: Array<{
        title: string;
        link: string;
        description: string;
        author: string;
        guid: string;
        pubDate: Temporal.Instant;
        updated: Temporal.Instant;
    }> = [];
    const promises = notes.flatMap((note) =>
        note.map(async ({ noteCard, id }) => {
            const link = `${urlPrex}/${id}`;
            // The id may carry a token that changes
            const guid = `${urlPrex}/${noteCard.noteId || id.split('?', 1)[0]}`;
            const { title, description, pubDate, updated } = await getFullNote(link, displayLivePhoto);
            return {
                title,
                link,
                description,
                author: noteCard.user.nickName,
                guid,
                pubDate,
                updated,
            };
        })
    );
    data.push(...(await Promise.all(promises)));
    return data;
}

async function getFullNote(link, displayLivePhoto) {
    const data = await cache.tryGet(`xiaohongshu:note:${link}:live-photo=${Boolean(displayLivePhoto)}`, async () => {
        const res = await fetchWithProxy(link, config.xiaohongshu.cookie);
        const state = await extractState(load(res), '__INITIAL_STATE__', link);
        const note = state.note?.noteDetailMap?.[state.note.firstNoteId]?.note;
        if (!note) {
            throw new Error(`Xiaohongshu returned no note for ${link}, which is what its login page looks like`);
        }
        const title = note.title;
        const desc = escapeText(note.desc).replaceAll('\n', '<br>');
        const pubDate = parseDate(note.time, 'x');
        const updated = parseDate(note.lastUpdateTime, 'x');

        let mediaContent = '';
        if (note.type === 'video') {
            const originVideoKey = note.video?.consumer?.originVideoKey;
            const videoUrls: string[] = [];

            if (originVideoKey) {
                videoUrls.push(`http://sns-video-al.xhscdn.com/${originVideoKey}`);
            }

            const streamTypes = ['av1', 'h264', 'h265', 'h266'];
            for (const type of streamTypes) {
                const streams = note.video?.media?.stream?.[type];
                if (!streams?.length) {
                    continue;
                }
                const stream = streams[0];
                if (stream.masterUrl) {
                    videoUrls.push(stream.masterUrl);
                }
                if (stream.backupUrls?.length) {
                    videoUrls.push(...stream.backupUrls);
                }
            }

            const posterUrl = note.imageList?.[0]?.urlDefault;

            if (videoUrls.length > 0) {
                mediaContent = `<video controls ${posterUrl ? `poster="${posterUrl}"` : ''}>
                    ${videoUrls.map((url) => `<source src="${url}" type="video/mp4">`).join('\n')}
                </video><br>`;
            }
        } else {
            mediaContent = note.imageList
                .map((image) => {
                    if (image.livePhoto && displayLivePhoto) {
                        const videoUrls: string[] = [];

                        const streamTypes = ['av1', 'h264', 'h265', 'h266'];
                        for (const type of streamTypes) {
                            const streams = image.stream?.[type];
                            if (!streams?.length) {
                                continue;
                            }
                            if (streams[0].masterUrl) {
                                videoUrls.push(streams[0].masterUrl);
                            }
                            if (streams[0].backupUrls?.length) {
                                videoUrls.push(...streams[0].backupUrls);
                            }
                        }

                        if (videoUrls.length > 0) {
                            return `<video controls poster="${image.urlDefault}">
                            ${videoUrls.map((url) => `<source src="${url}" type="video/mp4">`).join('\n')}
                        </video>`;
                        }
                    }
                    return `<img src="${image.urlDefault}">`;
                })
                .join('<br>');
        }

        const description = `${mediaContent}<br>${desc}`;
        return {
            title: title || note.desc,
            description,
            pubDate,
            updated,
        };
    });
    return data;
}

async function getUserWithCookie(url: string) {
    const cookie = config.xiaohongshu.cookie;
    const res = await fetchWithProxy(url, cookie);
    const $ = load(res);
    const { userPageData, notes } = await readUser($, url);

    const tokenizedPaths = new Map<string, string>();

    $('#userPostedFeeds a[href*="xsec_token"]').each((_, item) => {
        const href = $(item).attr('href');
        if (!href) {
            return;
        }

        const match = href.match(/\/([0-9a-f]{24})(?:\?|$)/i);
        if (match && href.includes('?')) {
            tokenizedPaths.set(match[1], href);
        }
    });

    for (const item of notes.flat()) {
        if (!item.id) {
            throw new Error(`Xiaohongshu returned notes without their ids for ${url}, which it does when XIAOHONGSHU_COOKIE is not logged in`);
        }
        const path = tokenizedPaths.get(item.id);

        if (path) {
            item.id += path.slice(path.indexOf('?'));
        }
    }
    return { userPageData, notes };
}

type StateName = '__INITIAL_STATE__' | '__INITIAL_SSR_STATE__';

const findStateScript = ($: CheerioAPI, name: StateName) =>
    $('script')
        .toArray()
        .map((element) => $(element).text())
        .find((script) => new RegExp(String.raw`window\.${name}\s*=`).test(script));

// The state is a script rather than JSON: it contains undefined, new Map([]) and new Set([])
const maxStateSteps = 100000;

async function extractState($: CheerioAPI, name: StateName, url: string): Promise<any> {
    const script = findStateScript($, name);
    if (!script) {
        throw new Error(`Xiaohongshu returned a page without ${name} for ${url}`);
    }
    try {
        return await evaluateScriptData(script, name, maxStateSteps);
    } catch (error) {
        throw new Error(`${name} of ${url} could not be parsed: ${error instanceof Error ? error.message : error}`, { cause: error });
    }
}

async function checkCookie() {
    const cookie = config.xiaohongshu.cookie;
    if (!cookie) {
        return false;
    }
    const res = await ofetch('https://edith.xiaohongshu.com/api/sns/web/v2/user/me', {
        headers: getHeaders(cookie),
    });
    return res?.code === 0 && !!res.data?.user_id;
}

export { checkCookie, getBoard, getUser, getUserWithCookie, renderNotesFulltext };
