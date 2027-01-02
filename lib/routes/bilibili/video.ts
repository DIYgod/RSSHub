import type { Context } from 'hono';
import { FetchError } from 'ofetch';

import { config } from '@/config';
import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import { ViewType } from '@/types';
import got from '@/utils/got';
import { isWorker } from '@/utils/is-worker';
import logger from '@/utils/logger';
import type { Page } from '@/utils/playwright';
import { getPlaywrightPage } from '@/utils/playwright';
import { parseDate, parseDuration } from '@/utils/time';

import type { BilibiliWebDynamicResponse, Item2 } from './api-interface';
import cache from './cache';
import { askUnlessRefused, assertAnswered, isRefusal, retryRefusals } from './refusal';
import utils, { getVideoUrl } from './utils';

export const route: Route = {
    path: '/user/video/:uid/:embed?',
    categories: ['social-media'],
    view: ViewType.Videos,
    example: '/bilibili/user/video/2267573',
    parameters: { uid: '用户 id, 可在 UP 主主页中找到', embed: '默认为开启内嵌视频, 任意值为关闭' },
    features: {
        requireConfig: false,
        requirePuppeteer: true,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['space.bilibili.com/:uid'],
            target: '/user/video/:uid',
        },
    ],
    name: 'UP 主投稿',
    maintainers: ['DIYgod', 'Konano', 'pseudoyu'],
    handler,
};

interface VideoItem {
    aid: number;
    author?: string;
    bvid?: string;
    comment?: number;
    created: number;
    description: string;
    length: string;
    pic: string;
    title: string;
}

interface VideoListData {
    list?: {
        vlist?: VideoItem[];
    };
}

interface VideoListResponse {
    code?: number;
    data?: VideoListData;
    message?: string;
}

interface ArchiveItem {
    aid: number;
    bvid?: string;
    desc?: string;
    duration?: number;
    pic: string;
    pubdate: number;
    title: string;
}

interface ArchiveSearchResponse {
    code?: number;
    data?: {
        archives?: ArchiveItem[];
    };
    message?: string;
}

type BrowserResponse = Awaited<ReturnType<Page['waitForResponse']>>;

const videoListApiPath = '/x/space/wbi/arc/search';
const riskControlCode = -352;
const videoListApiAttempts = 3;
const pinnedPostTag = '置顶';
const allowedBrowserRequestTypes = new Set(['document', 'script', 'xhr', 'fetch', 'image', 'font', 'stylesheet', 'other']);
// A Worker's remote browser session runs out of memory after about 30 seconds on a page stuck in
// Bilibili's risk control, so give up before that and return an error RSSHub can report.
const browserResponseTimeout = 20000;
const browserCloseTimeout = 90000;

const getErrorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// A FetchError quotes the full request URL, signed query and all, so only its origin goes into the
// message that clients see
const getPublicErrorMessage = (cause: unknown) => {
    const message = getErrorMessage(cause);
    if (!(cause instanceof FetchError) || !cause.request) {
        return message;
    }

    const url = typeof cause.request === 'string' ? cause.request : cause.request.url;
    return URL.canParse(url) ? message.replaceAll(url, () => new URL(url).origin) : message;
};

const isVideoListApiResponse = (response: BrowserResponse) => {
    const request = response.request();
    return response.url().includes(videoListApiPath) && request.method() === 'GET' && (request.resourceType() === 'xhr' || request.resourceType() === 'fetch');
};

const waitForVideoListResponse = async (page: Page) => {
    try {
        return {
            response: await page.waitForResponse(isVideoListApiResponse, { timeout: browserResponseTimeout }),
        };
    } catch (error) {
        return { error };
    }
};

const navigateToVideoPage = async (page: Page, videoUrl: string) => {
    try {
        await page.goto(videoUrl, { timeout: browserResponseTimeout, waitUntil: 'domcontentloaded' });
    } catch (error) {
        logger.warn(`[bilibili/video] video page navigation did not finish before the response wait ended: ${getErrorMessage(error)}`);
    }
};

const getVideoListResponse = async (responsePromise: ReturnType<typeof waitForVideoListResponse>) => {
    const videoListResponseResult = await responsePromise;
    if ('error' in videoListResponseResult) {
        throw new Error(`Bilibili browser mode did not receive a video list response within ${browserResponseTimeout}ms: ${getErrorMessage(videoListResponseResult.error)}`);
    }

    return videoListResponseResult.response;
};

const waitForVideoListResponseFromVideoPage = async (page: Page, videoUrl: string): Promise<BrowserResponse> => {
    const videoListResponsePromise = waitForVideoListResponse(page);
    await navigateToVideoPage(page, videoUrl);

    const response = await getVideoListResponse(videoListResponsePromise);

    if (response.status() !== 200) {
        throw new Error(`Bilibili browser mode returned unexpected video list API status ${response.status()}`);
    }

    const contentType = response.headers()['content-type'];
    if (!contentType?.includes('application/json')) {
        throw new Error(`Bilibili browser mode returned non-JSON response with status ${response.status()}; BILIBILI_COOKIE_* may be required`);
    }

    return response;
};

async function applyCookie(page: Page, cookie: string) {
    const cookies = cookie
        .split(';')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => {
            const equalIndex = item.indexOf('=');
            if (equalIndex <= 0) {
                return;
            }

            return {
                name: item.slice(0, equalIndex).trim(),
                value: item.slice(equalIndex + 1).trim(),
                domain: '.bilibili.com',
                path: '/',
            };
        })
        .filter((item) => item !== undefined);

    if (cookies.length > 0) {
        await page.context().addCookies(cookies);
    }
}

async function requestVideoList(uid: string, cookie: string, wbiVerifyString: string): Promise<VideoListResponse> {
    // A fresh dm_img_* fingerprint and wts on every call, so each attempt carries a new signature
    const params = utils.addWbiVerifyInfo(
        utils.addDmVerifyInfoWithInter(`mid=${uid}&ps=30&tid=0&pn=1&keyword=&order=pubdate&platform=web&web_location=1550101&order_avoided=true`, utils.getDmImgList(), utils.getDmImgInter()),
        wbiVerifyString
    );
    const response = await got(`https://api.bilibili.com${videoListApiPath}?${params}`, {
        headers: {
            Referer: `https://space.bilibili.com/${uid}`,
            origin: 'https://space.bilibili.com',
            Cookie: cookie,
        },
    });
    return response.data;
}

// From Cloudflare Workers, the risk control of the video list API rejects requests one by one with
// -352 and lets roughly a third through, so a newly signed request often passes. The cookie stays
// the same: the endpoints that make a new visitor cookie answer Workers with a 412.
async function requestVideoListWithRetry(uid: string, cookie: string, wbiVerifyString: string, attempt = 1): Promise<VideoListResponse> {
    const data = await requestVideoList(uid, cookie, wbiVerifyString);
    if (data.code !== riskControlCode || attempt >= videoListApiAttempts) {
        if (attempt > 1) {
            logger.info(`[bilibili/video] video list API answered code ${data.code ?? 0} on attempt ${attempt}`);
        }
        return data;
    }

    return requestVideoListWithRetry(uid, cookie, wbiVerifyString, attempt + 1);
}

async function fetchVideoListFromApi(uid: string): Promise<VideoListData> {
    // The API takes a visitor cookie instead of the w_webid from the space page, which now sits
    // behind a 412 proof-of-work challenge for plain requests.
    const cookie = cache.getConfiguredCookie() ?? (await cache.getVisitorCookie());
    const wbiVerifyString = await cache.getWbiVerifyString();

    const data = await requestVideoListWithRetry(uid, cookie, wbiVerifyString);
    if (data.code) {
        logger.error(JSON.stringify(data.data));
        assertAnswered(data, 'fetching');
    }

    if (!data.data) {
        throw new Error('Bilibili video list response does not contain video list data');
    }

    return data.data;
}

// Skips the pinned post: it can be years old, and the feed would gain and lose it each time the route
// switches between the dynamic feed and the video list API.
const toVideoItem = (post: Item2): VideoItem | undefined => {
    const author = post.modules.module_author;
    const archive = post.modules.module_dynamic?.major?.archive;
    if (post.type !== 'DYNAMIC_TYPE_AV' || !archive || !author?.pub_ts || post.modules.module_tag?.text === pinnedPostTag) {
        return;
    }

    return {
        aid: Number(archive.aid),
        author: author.name,
        bvid: archive.bvid,
        comment: post.modules.module_stat?.comment?.count,
        created: author.pub_ts,
        description: archive.desc ?? '',
        length: archive.duration_text ?? '',
        pic: archive.cover,
        title: archive.title,
    };
};

// The uploads among the newest posts of the space's dynamic feed, where each upload is a post. Only
// the first page is read, so it lists fewer uploads than the video list API, but the feed API needs
// no WBI signature and its risk control lets Cloudflare Workers through at any hour, while the video
// list API turns away almost every request from them from about 1 a.m. to 9 a.m. China time.
async function fetchVideoListFromDynamicFeed(uid: string): Promise<VideoListData> {
    const cookie = cache.getConfiguredCookie() ?? (await cache.getVisitorCookie());
    const params = utils.addDmVerifyInfo(`offset=&host_mid=${uid}&platform=web&features=itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote`, utils.getDmImgList());
    const response = await got(`https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?${params}`, {
        headers: {
            Referer: `https://space.bilibili.com/${uid}/`,
            Cookie: cookie,
        },
    });
    const data: BilibiliWebDynamicResponse = response.data;
    assertAnswered(data, 'fetching the dynamic feed');

    const vlist = (data.data?.items ?? []).map((post) => toVideoItem(post)).filter((item) => item !== undefined);
    if (vlist.length === 0) {
        throw new Error('The first page of the dynamic feed has no uploads');
    }

    return { list: { vlist } };
}

// The uploads as the space page's search lists them, newest first. It needs no WBI signature, and
// its risk control often lets through requests that the video list API turns away.
async function fetchVideoListFromArchiveSearch(uid: string): Promise<VideoListData> {
    const cookie = cache.getConfiguredCookie() ?? (await cache.getVisitorCookie());
    const data = await retryRefusals(async (): Promise<ArchiveSearchResponse> => {
        const response = await got(`https://api.bilibili.com/x/series/recArchivesByKeywords?mid=${uid}&keywords=&ps=30&pn=1&orderby=senddate`, {
            headers: {
                Referer: `https://space.bilibili.com/${uid}`,
                origin: 'https://space.bilibili.com',
                Cookie: cookie,
            },
        });
        assertAnswered(response.data, 'searching the uploads');
        return response.data;
    });

    const archives = data.data?.archives ?? [];
    return {
        list: {
            vlist: archives.map((archive) => ({
                aid: archive.aid,
                bvid: archive.bvid,
                created: archive.pubdate,
                description: archive.desc ?? '',
                length: archive.duration === undefined ? '' : String(archive.duration),
                pic: archive.pic,
                title: archive.title,
            })),
        },
    };
}

async function fetchVideoListFromBrowser(uid: string): Promise<VideoListData> {
    const cookie = cache.getConfiguredCookie();
    const videoUrl = `https://space.bilibili.com/${uid}/video`;
    logger.info(`[bilibili/video] fetching via playwright: ${videoUrl}`);

    const { destroy, page } = await getPlaywrightPage(videoUrl, {
        closeTimeout: browserCloseTimeout,
        noGoto: true,
        onBeforeLoad: async (page) => {
            // Applied before the configured cookie so that BILIBILI_COOKIE_* can still override it
            await utils.disableAutoTranslate(page);
            if (cookie) {
                await applyCookie(page, cookie);
            }

            await page.route('**/*', (route) => {
                const request = route.request();
                return allowedBrowserRequestTypes.has(request.resourceType()) ? route.continue() : route.abort();
            });
        },
        gotoConfig: { waitUntil: 'domcontentloaded' },
    });

    try {
        const response = await waitForVideoListResponseFromVideoPage(page, videoUrl);
        const data: VideoListResponse = await response.json();
        if (data.code) {
            logger.error(JSON.stringify(data.data));
            throw new Error(`Got error code ${data.code} while fetching in browser mode: ${data.message}`);
        }

        if (!data.data) {
            throw new Error('Bilibili browser response does not contain video list data');
        }

        return data.data;
    } finally {
        await destroy();
    }
}

const videoListApi = { name: 'video list API', fetchVideoList: (uid: string) => askUnlessRefused('video-list', () => fetchVideoListFromApi(uid)) };
const dynamicFeed = { name: 'dynamic feed', fetchVideoList: (uid: string) => askUnlessRefused('web-feed', () => fetchVideoListFromDynamicFeed(uid)) };
const archiveSearch = { name: 'upload search', fetchVideoList: fetchVideoListFromArchiveSearch };
const browserMode = { name: 'browser mode', fetchVideoList: fetchVideoListFromBrowser };
// Workers get the dynamic feed at any hour, by their browser if need be. Other servers are more likely to get the upload search.
const sources = isWorker ? [videoListApi, dynamicFeed, archiveSearch, browserMode] : [videoListApi, archiveSearch, dynamicFeed, browserMode];

// When every source fails, the error names each one's reason: the browser mode error alone (often a
// missing browser) hides that the APIs were turned away, for example with a 412.
async function getVideoList(uid: string, remaining = sources, failures: string[] = []): Promise<VideoListData> {
    const [{ name, fetchVideoList }, ...rest] = remaining;
    try {
        return await fetchVideoList(uid);
    } catch (error) {
        const allFailures = [...failures, `${name}: ${getPublicErrorMessage(error)}`];
        // The browser waits for an answer of the video list API, too, and its page sends dozens of requests on the way
        const isBrowserUseless = !isWorker && name === videoListApi.name && isRefusal(error);
        const next = isBrowserUseless ? rest.filter((source) => source !== browserMode) : rest;
        if (next.length === 0) {
            throw new Error(`Failed to fetch the video list of user ${uid}; ${allFailures.join('; ')}`, { cause: error });
        }
        logger.warn(`[bilibili/video] ${name} failed, trying the ${next[0].name}: ${error}`);
        return getVideoList(uid, next, allFailures);
    }
}

async function handler(ctx: Context) {
    const isJsonFeed = ctx.req.query('format') === 'json';

    const uid = ctx.req.param('uid')!;
    if (!/^\d+$/.test(uid)) {
        throw new InvalidParameterError('Invalid uid');
    }
    const embed = !ctx.req.param('embed');
    const data = await getVideoList(uid);
    const videos = data.list?.vlist ?? [];

    let name = videos[0]?.author || uid;
    let face: string | undefined;

    try {
        const usernameAndFace = await cache.getUsernameAndFaceFromUID(uid);
        name = usernameAndFace[0] || name;
        face = usernameAndFace[1] ?? undefined;
    } catch (error) {
        logger.warn(`[bilibili/video] failed to fetch user profile: ${error}`);
    }

    return {
        title: `${name} 的 bilibili 空间`,
        link: `https://space.bilibili.com/${uid}`,
        description: `${name} 的 bilibili 空间`,
        image: face ?? undefined,
        logo: face ?? undefined,
        icon: face ?? undefined,
        item: await Promise.all(
            videos.map(async (item) => {
                const subtitles = isJsonFeed && !config.bilibili.excludeSubtitles && item.bvid ? await cache.getVideoSubtitleAttachment(item.bvid) : [];
                return {
                    title: item.title,
                    description: utils.renderUGCDescription(embed, item.pic, item.description, String(item.aid), undefined, item.bvid),
                    pubDate: parseDate(item.created * 1000),
                    link: item.created > utils.bvidTime && item.bvid ? `https://www.bilibili.com/video/${item.bvid}` : `https://www.bilibili.com/video/av${item.aid}`,
                    author: name,
                    comments: item.comment,
                    attachments: item.bvid
                        ? [
                              {
                                  url: getVideoUrl(item.bvid),
                                  mime_type: 'text/html',
                                  duration_in_seconds: parseDuration(item.length),
                              },
                              ...subtitles,
                          ]
                        : undefined,
                };
            })
        ),
    };
}
