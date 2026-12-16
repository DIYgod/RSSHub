import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Language, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import { PRESETS } from '@/utils/header-generator';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const API_BASE_URL = 'https://api.unitree.com/website';
const SITE_BASE_URL = 'https://www.unitree.com';
const DEFAULT_LIMIT = 20;
const DETAIL_CONCURRENCY = 5;
const REQUEST_OPTIONS = {
    // Unitree API WAF rejects the default macOS header preset with HTTP 567
    headerGeneratorOptions: PRESETS.MODERN_WINDOWS_CHROME,
    headers: {
        referer: `${SITE_BASE_URL}/`,
    },
};

interface LocaleConfig {
    apiLang: 'cn' | 'en';
    newsUrl: string;
    feedTitle: string;
    feedDescription: string;
    feedLanguage: Language;
}

const LOCALE_CONFIGS: Record<'cn' | 'en', LocaleConfig> = {
    cn: {
        apiLang: 'cn',
        newsUrl: `${SITE_BASE_URL}/cn/news`,
        feedTitle: '宇树科技 - 新闻中心',
        feedDescription: '宇树科技官方新闻中心与媒体报道全文。',
        feedLanguage: 'zh-CN',
    },
    en: {
        apiLang: 'en',
        newsUrl: `${SITE_BASE_URL}/news`,
        feedTitle: 'Unitree Robotics - News Center',
        feedDescription: 'Official news and media coverage from Unitree Robotics.',
        feedLanguage: 'en',
    },
};

interface UnitreeNewsListItem {
    id: string;
    title: string;
    description?: string;
    content?: string;
    cover?: string;
    link?: string;
    postTime?: string;
    publisher?: string;
    tags?: string;
}

interface UnitreeNewsListResponse {
    code: number;
    errorMsg?: string;
    data?: {
        items?: UnitreeNewsListItem[];
    };
}

interface UnitreeArticleAuthor {
    name?: string;
}

interface UnitreeArticleCategory {
    name?: string;
}

interface UnitreeArticleTag {
    name?: string;
}

interface UnitreeArticle {
    content?: string;
    cover?: string;
    author?: UnitreeArticleAuthor;
    category?: UnitreeArticleCategory;
    tags?: UnitreeArticleTag[];
}

interface UnitreeNewsDetailResponse {
    code: number;
    errorMsg?: string;
    data?: {
        article?: UnitreeArticle;
    };
}

const CN_LANG_ALIASES = new Set(['cn', 'zh', 'zh-cn']);
const EN_LANG_ALIASES = new Set(['en', 'en-us']);

const resolveLocaleConfig = (langParam?: string): LocaleConfig => {
    const normalized = (langParam || 'cn').toLowerCase();
    if (CN_LANG_ALIASES.has(normalized)) {
        return LOCALE_CONFIGS.cn;
    }
    if (EN_LANG_ALIASES.has(normalized)) {
        return LOCALE_CONFIGS.en;
    }
    throw new InvalidParameterError(`Unsupported language parameter "${langParam}". Expected "cn" or "en".`);
};

const resolveExternalLink = (rawLink: string | undefined): string | undefined => {
    const trimmed = rawLink?.trim();
    if (!trimmed) {
        return undefined;
    }
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        return trimmed;
    }
    return undefined;
};

const extractCategories = (article: UnitreeArticle | undefined, rawTags: string | undefined): string[] | undefined => {
    const categories = new Set<string>();
    const categoryName = article?.category?.name?.trim();
    if (categoryName) {
        categories.add(categoryName);
    }
    const tags = article?.tags ?? [];
    for (const tag of tags) {
        const tagName = tag.name?.trim();
        if (tagName) {
            categories.add(tagName);
        }
    }
    if (rawTags) {
        for (const tag of rawTags.split(',')) {
            const tagName = tag.trim();
            if (tagName) {
                categories.add(tagName);
            }
        }
    }
    return categories.size > 0 ? [...categories] : undefined;
};

const fetchNewsDetail = (item: UnitreeNewsListItem, config: LocaleConfig): Promise<DataItem> => {
    const externalLink = resolveExternalLink(item.link);
    const link = externalLink ?? `${config.newsUrl}/${encodeURIComponent(item.id)}`;
    const pubDate = item.postTime ? parseDate(item.postTime, 8) : undefined;
    const coverImage = item.cover?.trim() || undefined;
    const publisher = item.publisher?.trim() || undefined;

    if (externalLink) {
        const category = extractCategories(undefined, item.tags);
        const result: DataItem = {
            title: item.title,
            link,
            description: item.content || item.description,
            pubDate,
            author: publisher,
            category,
            image: coverImage,
        };
        return Promise.resolve(result);
    }

    return cache.tryGet<DataItem>(`unitree:news:${config.apiLang}:${item.id}`, async () => {
        const detailResponse = await ofetch<UnitreeNewsDetailResponse>(`${API_BASE_URL}/news/info`, {
            ...REQUEST_OPTIONS,
            query: {
                id: item.id,
            },
        });

        if (detailResponse.code !== 100) {
            throw new Error(`Unitree API error for item ${item.id} (code ${detailResponse.code}): ${detailResponse.errorMsg || 'Failed to fetch article detail'}`);
        }

        const article = detailResponse.data?.article;
        const description = article?.content || item.content || item.description;
        const author = article?.author?.name?.trim() || publisher;
        const category = extractCategories(article, item.tags);
        const image = coverImage || article?.cover?.trim() || undefined;

        const result: DataItem = {
            title: item.title,
            link,
            description,
            pubDate,
            author,
            category,
            image,
        };

        return result;
    });
};

const getPostTimeMs = (item: UnitreeNewsListItem): number => (item.postTime ? (parseDate(item.postTime, 8)?.epochMilliseconds ?? 0) : 0);

async function handler(ctx: Context): Promise<Data> {
    const config = resolveLocaleConfig(ctx.req.param('lang'));
    const listResponse = await ofetch<UnitreeNewsListResponse>(`${API_BASE_URL}/news/list/v2`, {
        ...REQUEST_OPTIONS,
        query: {
            lang: config.apiLang,
        },
    });

    if (listResponse.code !== 100) {
        throw new Error(`Unitree API error (code ${listResponse.code}): ${listResponse.errorMsg || 'Failed to fetch news list'}`);
    }

    const rawItems = listResponse.data?.items ?? [];
    const listItems = rawItems.toSorted((a, b) => getPostTimeMs(b) - getPostTimeMs(a)).slice(0, getRouteLimit(ctx, DEFAULT_LIMIT));
    const items = await pMap(listItems, (item) => fetchNewsDetail(item, config), {
        concurrency: DETAIL_CONCURRENCY,
    });

    return {
        title: config.feedTitle,
        description: config.feedDescription,
        link: config.newsUrl,
        language: config.feedLanguage,
        item: items,
    };
}

export const route: Route = {
    path: '/news/:lang?',
    name: 'News',
    url: 'www.unitree.com/cn/news',
    example: '/unitree/news',
    categories: ['new-media'],
    view: ViewType.Articles,
    maintainers: ['chaster987'],
    parameters: {
        lang: {
            description: 'Site language edition (`cn` for Chinese, `en` for English).',
            default: 'cn',
            options: [
                { value: 'cn', label: '中文 (unitree.com/cn/news)' },
                { value: 'en', label: 'English (unitree.com/news)' },
            ],
        },
    },
    description: 'Full-text official news and media coverage from Unitree Robotics (`cn` by default, or `en` for the English edition), supporting the common `limit` parameter.',
    zh: {
        name: '新闻中心',
        parameters: {
            lang: {
                description: '站点语言版本（默认 `cn` 对应中文站，`en` 对应英文站）。',
                default: 'cn',
                options: [
                    { value: 'cn', label: '中文 (unitree.com/cn/news)' },
                    { value: 'en', label: 'English (unitree.com/news)' },
                ],
            },
        },
        description: '获取宇树科技官方新闻中心全文内容（默认中文站 `cn`，传入 `en` 可切换至英文站），支持通用 `limit` 参数。',
    },
    radar: [
        {
            title: 'News (CN)',
            source: ['www.unitree.com/cn/news', 'www.unitree.com/cn/news/:id'],
            target: '/news/cn',
        },
        {
            title: 'News (EN)',
            source: ['www.unitree.com/news', 'www.unitree.com/news/:id'],
            target: '/news/en',
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
        supportRadar: true,
    },
    handler,
};
