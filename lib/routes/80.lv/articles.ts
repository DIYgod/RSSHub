import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { ArticleDetail } from './templates/description';
import { renderArticleDescription } from './templates/description';

interface ListItem {
    slug: string;
    date: string;
    author?: { name: string };
    image: { original: string };
    tags?: Array<{ slug: string; name: string }>;
}

const CATEGORY_OPTIONS = [
    { slug: 'all', name: 'All Articles' },
    { slug: 'news', name: 'News' },
    { slug: 'interview', name: 'Interviews' },
    { slug: 'game-development', name: 'Game Development' },
    { slug: 'gamedev', name: 'Gamedev' },
    { slug: 'environment-art', name: 'Environment Art' },
    { slug: 'character-art', name: 'Character Art' },
    { slug: 'vfx', name: 'VFX' },
    { slug: 'props', name: 'Props' },
    { slug: 'animation', name: 'Animation' },
    { slug: 'materials', name: 'Materials' },
    { slug: 'tech', name: 'Tech' },
    { slug: 'events', name: 'Events' },
    { slug: 'digest', name: 'Digest' },
    { slug: 'feature', name: 'Feature' },
    { slug: 'marketplace', name: 'Marketplace' },
    { slug: 'game-biz-institute', name: 'GBI' },
    { slug: '80-level-china', name: '80 Level China' },
];

async function handler(ctx: Context): Promise<Data> {
    const rawCategory = ctx.req.param('category');
    const category = rawCategory && rawCategory !== 'all' ? rawCategory : undefined;
    const limit = Math.min(getRouteLimit(ctx, 20), 100);

    const listRes = await ofetch<{ items: ListItem[] }>('https://80.lv/api/articles/list', {
        query: category === '80-level-china' ? { page: 1, total: limit, is_chinese: 1 } : { page: 1, total: limit, category },
    });

    const items = await pMap(
        listRes.items,
        (listItem) =>
            cache.tryGet(`80.lv:article:${listItem.slug}`, async () => {
                const detail = await ofetch<ArticleDetail>(`https://80.lv/api/articles/${listItem.slug}`);

                return {
                    title: detail.subtitle ? `${detail.title} ${detail.subtitle}` : detail.title,
                    link: `https://80.lv/articles/${listItem.slug}`,
                    description: renderArticleDescription(detail),
                    pubDate: parseDate(detail.meta?.['article-article:published_time']?.content ?? detail.aside?.date ?? listItem.date),
                    author: [...new Set([detail.aside?.author?.name, detail.aside?.interviewer?.name, listItem.author?.name].filter(Boolean))].join(', '),
                    category: (detail.aside?.tags ?? listItem.tags ?? []).map((tag) => tag.name),
                    image: listItem.image.original,
                };
            }),
        { concurrency: 5 }
    );

    const categoryLabel = category ? (CATEGORY_OPTIONS.find((option) => option.slug === category)?.name ?? listRes.items.flatMap((item) => item.tags ?? []).find((tag) => tag.slug === category)?.name ?? category) : 'Articles';

    return {
        title: `80 Level - ${categoryLabel}`,
        link: category ? `https://80.lv/articles/${category}` : 'https://80.lv/articles',
        language: category === '80-level-china' ? 'zh-CN' : 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/articles/:category?',
    name: 'Articles',
    url: '80.lv/articles',
    example: '/80.lv/articles',
    categories: ['game'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    parameters: {
        category: {
            description: 'Category slug from `https://80.lv/articles/:category` (`all` or omitted for all articles; supports `news`, `interview`, `game-development`, `environment-art`, `tech`, `vfx`, `80-level-china`, etc.).',
            default: 'all',
            options: CATEGORY_OPTIONS.map((item) => ({ value: item.slug, label: item.name })),
        },
    },
    description: 'Full-text articles from 80 Level covering game development, environment/character art, VFX, tech, and developer interviews. Fetches 20 entries by default; supports the common `limit` query parameter (1-100).',
    zh: {
        name: '文章',
        parameters: {
            category: {
                description: '分类标识（对应 `https://80.lv/articles/:category`，默认 `all` 或留空为全部文章；支持 `news`、`interview`、`game-development`、`environment-art`、`tech`、`vfx`、`80-level-china` 等）。',
                default: 'all',
                options: CATEGORY_OPTIONS.map((item) => ({ value: item.slug, label: item.name })),
            },
        },
        description: '获取 80 Level 官方文章全文（涵盖游戏开发、环境与角色美术、VFX、图形技术及开发者专访）。默认获取 20 篇，支持通用 `limit` 参数（1-100）。',
    },
    radar: [
        {
            source: ['80.lv/', '80.lv/articles'],
            target: '/articles',
        },
        ...CATEGORY_OPTIONS.filter((item) => item.slug !== 'all').map((item) => ({
            source: [`80.lv/articles/${item.slug}`],
            target: `/articles/${item.slug}`,
        })),
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
        supportRadar: true,
    },
    handler,
};
