import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { HeroVideo } from './templates/description';
import { renderFallbackDescription, renderHeroVideos } from './templates/description';

const BLOG_URL = 'https://ai.meta.com/blog/';
const GRAPHQL_URL = 'https://ai.meta.com/api/graphql/';
const GRAPHQL_DOC_ID = '9516719638450392';
const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 100;
const DETAIL_CONCURRENCY = 5;
const MAX_ICON_SVG_SIZE = 64;

const DOCUMENT_HEADERS = {
    // All these headers are required
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
};

interface LsdData {
    token: string;
}

interface SiteData {
    haste_session: string;
    hsi: string;
    __spin_r: number;
    __spin_b: string;
    __spin_t: number;
}

interface ServerData {
    LSD: LsdData;
    SiteData: SiteData;
}

type ServerJsDefineValue = LsdData | SiteData;
type ServerJsDefineEntry = [string, string[], ServerJsDefineValue];

interface ServerJsPayload {
    define?: ServerJsDefineEntry[];
}

interface GraphQLPost {
    title: string;
    description?: string;
    href: string;
    date: string;
    research_area?: string;
    image?: string;
}

interface GraphQLResponse {
    data?: {
        query?: GraphQLPost[];
    };
}

export const route: Route = {
    path: '/ai/blog',
    categories: ['programming'],
    example: '/meta/ai/blog',
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'AI Blog',
    maintainers: ['TonyRL'],
    url: 'ai.meta.com/blog/',
    radar: [
        {
            source: ['ai.meta.com/blog/', 'ai.meta.com'],
        },
    ],
    handler,
};

const normalizeHttpUrl = (raw: string | undefined, baseUrl: string): string | undefined => {
    const trimmed = raw?.trim();
    if (!trimmed) {
        return undefined;
    }
    try {
        const parsed = new URL(trimmed, baseUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.href;
        }
    } catch {
        return undefined;
    }
    return undefined;
};

const isLsdData = (value: ServerJsDefineValue): value is LsdData => 'token' in value;

const isSiteData = (value: ServerJsDefineValue): value is SiteData => '__spin_r' in value;

const extractServerData = ($: CheerioAPI): ServerData => {
    const nowMs = Temporal.Now.instant().epochMilliseconds;
    const server: ServerData = {
        LSD: { token: '' },
        SiteData: {
            haste_session: '',
            hsi: '',
            __spin_r: 0,
            __spin_b: 'trunk',
            __spin_t: nowMs,
        },
    };
    const script = $('script:contains("DTSGInitialData")').text();
    const match = script.match(/\(new ServerJS\(\)\)\.handle\((\{[\s\S]*?\})\);/);
    if (!match?.[1]) {
        return server;
    }

    const serverJs = JSON.parse(match[1]) as ServerJsPayload;
    const defineEntries = serverJs.define ?? [];
    for (const entry of defineEntries) {
        const [key, , value] = entry;
        if (key === 'LSD' && isLsdData(value)) {
            server.LSD = value;
        } else if (key === 'SiteData' && isSiteData(value)) {
            server.SiteData = value;
        }
    }
    return server;
};

const fetchRecentPosts = async (server: ServerData, limit: number): Promise<GraphQLPost[]> => {
    const spinT = String(server.SiteData.__spin_t || Temporal.Now.instant().epochMilliseconds);
    const clampedLimit = Math.min(limit, MAX_LIMIT);

    const data = await ofetch<GraphQLResponse>(GRAPHQL_URL, {
        method: 'POST',
        headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'sec-fetch-dest': 'empty',
            'sec-fetch-mode': 'cors',
            'sec-fetch-site': 'same-origin',
            'x-asbd-id': '359341',
            'x-fb-friendly-name': 'MetaAIBlogRecentPostSearchQuery',
            'x-fb-lsd': server.LSD.token,
        },
        body: new URLSearchParams({
            av: '0',
            __user: '0',
            __a: '1',
            __req: '1',
            dpr: '1',
            __ccg: 'EXCELLENT',
            __rev: String(server.SiteData.__spin_r || ''),
            lsd: server.LSD.token,
            __spin_r: String(server.SiteData.__spin_r || ''),
            __spin_b: server.SiteData.__spin_b || 'trunk',
            __spin_t: spinT,
            fb_api_caller_class: 'RelayModern',
            fb_api_req_friendly_name: 'MetaAIBlogRecentPostSearchQuery',
            variables: JSON.stringify({ input: { query: '', from: 0, limit: clampedLimit, tags: [], excludeObjectIDs: [] } }),
            server_timestamps: 'true',
            doc_id: GRAPHQL_DOC_ID,
        }),
        parseResponse: JSON.parse,
    });

    return data.data?.query ?? [];
};

const extractHeroVideos = ($: CheerioAPI, pageUrl: string): HeroVideo[] => {
    const videos: HeroVideo[] = [];
    const seen = new Set<string>();

    for (const el of $('div._amg5 video').toArray()) {
        const $video = $(el);
        const src = normalizeHttpUrl($video.attr('src') || $video.attr('data-src'), pageUrl);
        if (!src || seen.has(src)) {
            continue;
        }
        seen.add(src);
        const poster = normalizeHttpUrl($video.attr('poster'), pageUrl);
        videos.push(poster ? { src, poster } : { src });
    }

    return videos;
};

const normalizeBodyVideos = ($: CheerioAPI, body: Cheerio<AnyNode>, pageUrl: string): void => {
    for (const el of body.find('video').toArray()) {
        const $video = $(el);
        const src = normalizeHttpUrl($video.attr('src') || $video.attr('data-src'), pageUrl);
        const hasSourceChild = $video.find('source[src]').length > 0;

        if (!src && !hasSourceChild) {
            $video.remove();
            continue;
        }

        if (src) {
            $video.attr('src', src);
        }
        $video.attr('controls', '');

        const poster = normalizeHttpUrl($video.attr('poster'), pageUrl);
        if (poster) {
            $video.attr('poster', poster);
        } else {
            $video.removeAttr('poster');
        }

        $video.removeAttr('data-src controlslist autoplay muted loop playsinline class id style');
    }
};

const parseSvgSize = ($svg: Cheerio<AnyNode>): [number, number] | undefined => {
    const viewBox = $svg.attr('viewBox');
    if (viewBox) {
        const parts = viewBox.trim().split(/[\s,]+/);
        if (parts.length === 4) {
            const width = Number(parts[2]);
            const height = Number(parts[3]);
            if (width > 0 && height > 0) {
                return [width, height];
            }
        }
    }

    const width = Number($svg.attr('width'));
    const height = Number($svg.attr('height'));
    if (width > 0 && height > 0) {
        return [width, height];
    }

    return undefined;
};

const isSmallIconSvg = ($svg: Cheerio<AnyNode>): boolean => {
    if ($svg.closest('a, button').length > 0) {
        return true;
    }
    const size = parseSvgSize($svg);
    return size !== undefined && size[0] <= MAX_ICON_SVG_SIZE && size[1] <= MAX_ICON_SVG_SIZE;
};

const removeBlockIfEmpty = ($wrapper: Cheerio<AnyNode>): void => {
    if ($wrapper.length === 0) {
        return;
    }
    const hasText = $wrapper.text().trim().length > 0;
    const hasMedia = $wrapper.find('img, video, audio, iframe, table').length > 0;
    if (!hasText && !hasMedia) {
        $wrapper.remove();
    }
};

const cleanNoiseBlocks = ($: CheerioAPI, body: Cheerio<AnyNode>): void => {
    for (const el of body.find('div._ampf').toArray()) {
        const $el = $(el);
        const $wrapper = $el.closest('div._9bhp');
        $el.remove();
        removeBlockIfEmpty($wrapper);
    }

    for (const el of body.find('div._amh_').toArray()) {
        const $el = $(el);
        const text = $el.text();
        if (!text.includes('Our latest updates delivered to your inbox') && !text.includes('Subscribe to our newsletter')) {
            continue;
        }
        const $wrapper = $el.closest('div._9bhp');
        $el.remove();
        removeBlockIfEmpty($wrapper);
    }
};

const unwrapMediaButtons = ($: CheerioAPI, body: Cheerio<AnyNode>): void => {
    for (const el of body.find('button, [role="button"]').toArray()) {
        const $el = $(el);
        if ($el.find('img, video').length > 0) {
            $el.replaceWith($el.html() ?? '');
        } else {
            $el.remove();
        }
    }
};

const cleanArticleBody = ($: CheerioAPI, body: Cheerio<AnyNode>, pageUrl: string): string => {
    body.find('script, style, noscript').remove();
    cleanNoiseBlocks($, body);
    unwrapMediaButtons($, body);

    for (const el of body.find('svg').toArray()) {
        const $svg = $(el);
        if (isSmallIconSvg($svg)) {
            $svg.remove();
        }
    }

    normalizeBodyVideos($, body, pageUrl);
    body.find('*').removeAttr('style data-ms data-ms-clickable data-testid');

    return (body.html() ?? '').trim();
};

const isMetaAiArticleUrl = (rawUrl: string): string | undefined => {
    const normalized = normalizeHttpUrl(rawUrl, BLOG_URL);
    if (!normalized) {
        return undefined;
    }
    const parsed = new URL(normalized);
    return parsed.hostname === 'ai.meta.com' ? parsed.href : undefined;
};

const fetchArticleDescription = async (rawUrl: string, fallbackSummary: string): Promise<string> => {
    const articleUrl = isMetaAiArticleUrl(rawUrl);
    if (!articleUrl) {
        return renderFallbackDescription(fallbackSummary);
    }

    try {
        const cached = await cache.tryGet(articleUrl, async () => {
            const html = await ofetch(articleUrl, { headers: DOCUMENT_HEADERS });
            const $ = load(html);
            const heroHtml = renderHeroVideos(extractHeroVideos($, articleUrl));
            const $body = $('div._amgj').first();
            const bodyHtml = $body.length > 0 ? cleanArticleBody($, $body, articleUrl) : '';
            return `${heroHtml}${bodyHtml}` || renderFallbackDescription(fallbackSummary);
        });
        return typeof cached === 'string' && cached ? cached : renderFallbackDescription(fallbackSummary);
    } catch {
        return renderFallbackDescription(fallbackSummary);
    }
};

const buildItem = async (post: GraphQLPost): Promise<DataItem> => {
    const description = await fetchArticleDescription(post.href, post.description ?? '');
    const category = post.research_area?.trim();
    const item: DataItem = {
        title: post.title,
        description,
        link: post.href,
        pubDate: parseDate(post.date, 'MMMM D, YYYY'),
    };
    if (category) {
        item.category = [category];
    }
    if (post.image) {
        item.image = post.image;
    }
    return item;
};

async function handler(ctx: Context): Promise<Data> {
    const limit = getRouteLimit(ctx, DEFAULT_LIMIT);
    const res = await ofetch(BLOG_URL, { headers: DOCUMENT_HEADERS });
    const $ = load(res);
    const server = extractServerData($);
    const posts = await fetchRecentPosts(server, limit);
    const items = await pMap(posts, (post) => buildItem(post), { concurrency: DETAIL_CONCURRENCY });

    return {
        title: $('#pageTitle').text(),
        description: $('meta[name="description"]').attr('content'),
        image: $('link[rel="icon"]').attr('href'),
        link: BLOG_URL,
        item: items,
    };
}
