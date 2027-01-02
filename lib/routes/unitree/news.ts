import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import { PRESETS } from '@/utils/header-generator';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const API_BASE_URL = 'https://api.unitree.com/website';
const SITE_BASE_URL = 'https://www.unitree.com';
const REQUEST_OPTIONS = {
    // Unitree API WAF rejects the default macOS header preset with HTTP 567
    headerGeneratorOptions: PRESETS.MODERN_WINDOWS_CHROME,
};

interface UnitreeNewsListItem {
    id: string;
    title: string;
    cover?: string;
    postTime?: string;
}

interface UnitreeNewsListResponse {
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
    author?: UnitreeArticleAuthor;
    category?: UnitreeArticleCategory;
    tags?: UnitreeArticleTag[];
}

interface UnitreeNewsDetailResponse {
    data?: {
        article?: UnitreeArticle;
    };
}

async function handler(ctx: Context): Promise<Data> {
    const lang = (ctx.req.param('lang') || 'cn').toLowerCase();
    if (!['cn', 'zh', 'zh-cn', 'en', 'en-us'].includes(lang)) {
        throw new InvalidParameterError(`Unsupported language parameter "${ctx.req.param('lang')}". Expected "cn" or "en".`);
    }
    const apiLang = lang.startsWith('en') ? 'en' : 'cn';
    const newsUrl = apiLang === 'en' ? `${SITE_BASE_URL}/news` : `${SITE_BASE_URL}/cn/news`;
    const listResponse = await ofetch<UnitreeNewsListResponse>(`${API_BASE_URL}/news/list/v2`, {
        ...REQUEST_OPTIONS,
        query: {
            lang: apiLang,
        },
    });

    const listItems = listResponse.data?.items ?? [];
    const items = await pMap(
        listItems.toSorted((a, b) => b.postTime!.localeCompare(a.postTime!)).slice(0, getRouteLimit(ctx, 20)),
        (item) =>
            cache.tryGet<DataItem>(`unitree:news:${apiLang}:${item.id}`, async () => {
                const detailResponse = await ofetch<UnitreeNewsDetailResponse>(`${API_BASE_URL}/news/info`, {
                    ...REQUEST_OPTIONS,
                    query: {
                        id: item.id,
                    },
                });
                const article = detailResponse.data?.article;
                const tags = article?.tags ?? [];
                return {
                    title: item.title,
                    link: `${newsUrl}/${item.id}`,
                    description: article?.content,
                    pubDate: parseDate(item.postTime!, 8),
                    author: article?.author?.name,
                    category: [...new Set([article?.category?.name?.trim(), ...tags.map((tag) => tag.name?.trim())])] as string[],
                    image: item.cover,
                };
            }),
        { concurrency: 5 }
    );

    return {
        title: apiLang === 'en' ? 'Unitree Robotics - News Center' : '宇树科技 - 新闻中心',
        description: apiLang === 'en' ? 'Official news and media coverage from Unitree Robotics.' : '宇树科技官方新闻中心与媒体报道全文。',
        link: newsUrl,
        language: apiLang === 'en' ? 'en' : 'zh-CN',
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
