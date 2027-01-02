import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { getSite, LANG_PARAM_EN, LANG_PARAM_ZH } from './utils';

interface NewsEntry {
    title: string;
    slug: string;
    tags?: string[];
    coverImageUrl: string;
    publishDate: number | string;
}

async function handler(ctx: Context): Promise<Data> {
    const { baseUrl, language } = getSite(ctx.req.param('lang'));
    const response = await ofetch<{ data: NewsEntry[] }>(`${baseUrl}/api/news`, {
        query: {
            page: 1,
            locale: language === 'en' ? 'en' : 'zh',
        },
    });

    const items = await pMap(
        response.data.slice(0, getRouteLimit(ctx, 20)),
        (item) => {
            const link = `${baseUrl}/news/${encodeURIComponent(item.slug)}`;
            return cache.tryGet(`minimax:news:${link}`, async () => {
                const html = await ofetch<string>(link);
                const $ = load(html);
                const $content = $('article .prose, main');

                // Strip the page-level header block containing title/date in both payload and go layouts
                $content.find('h1').parent().remove();
                $content.find('img[src^="/_next/image"]').each((_, el) => {
                    const $img = $(el);
                    $img.attr('src', new URL($img.attr('src')!, baseUrl).searchParams.get('url')).removeAttr('srcset sizes data-nimg style');
                });

                const result: DataItem = {
                    title: item.title,
                    link,
                    description: $content.html(),
                    pubDate: parseDate(item.publishDate),
                    author: 'MiniMax',
                    category: item.tags?.length ? item.tags : undefined,
                    image: item.coverImageUrl,
                };
                return result;
            });
        },
        { concurrency: 5 }
    );

    return {
        title: `MiniMax News (${language})`,
        description: language === 'en' ? 'Official news, announcements, and partnership updates from MiniMax' : 'MiniMax 官方新闻、公司公告与生态合作动态',
        link: `${baseUrl}/news`,
        language,
        item: items,
    };
}

export const route: Route = {
    path: '/news/:lang?',
    name: 'News',
    url: 'minimax.io/news',
    example: '/minimax/news',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    parameters: {
        lang: LANG_PARAM_EN,
    },
    description: 'Full-text official news and announcements from MiniMax (`minimax.io/news` by default, or `minimax.cn/news` with `zh-CN`), supporting both modern and legacy article layouts and the common `limit` parameter.',
    zh: {
        name: '新闻',
        parameters: {
            lang: LANG_PARAM_ZH,
        },
        description: '获取 MiniMax 官方新闻、公告与生态动态全文（默认英文站 `minimax.io/news`，传入 `zh-CN` 可切换至中文站 `minimax.cn/news`），支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['minimax.io/news', 'www.minimax.io/news', 'minimax.io/news/:slug', 'www.minimax.io/news/:slug'],
            target: '/news',
        },
        {
            source: ['minimax.cn/news', 'www.minimax.cn/news', 'minimax.cn/news/:slug', 'www.minimax.cn/news/:slug'],
            target: '/news/zh-CN',
        },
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
