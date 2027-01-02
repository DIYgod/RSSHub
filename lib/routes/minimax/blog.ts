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

interface LdNode {
    '@id': string;
    '@type': string;
    name: string;
    datePublished: string;
    author: { '@id': string };
}

async function handler(ctx: Context): Promise<Data> {
    const { baseUrl, language } = getSite(ctx.req.param('lang'));
    const blogUrl = `${baseUrl}/blog`;
    const listHtml = await ofetch<string>(blogUrl);
    const $ = load(listHtml);

    const links = $('[class^="BlogList_grid__"] > a')
        .toArray()
        .slice(0, getRouteLimit(ctx, 20))
        .map((el) => baseUrl + $(el).attr('href'));

    const items = await pMap(
        links,
        (link) =>
            cache.tryGet(`minimax:blog:${link}`, async () => {
                const html = await ofetch<string>(link);
                const $ = load(html);
                const graph: LdNode[] = JSON.parse($('script[type="application/ld+json"]:contains("NewsArticle")').text())['@graph'];
                const article = graph.find((node) => node['@type'] === 'NewsArticle')!;
                const $header = $('article header');
                const $prose = $('article .prose');

                // Remove visual CSS glyph layer from KaTeX blocks while keeping accessible MathML
                $prose.find('.katex-html').remove();

                const categories = $header
                    .find('span[class*="rounded-"]')
                    .toArray()
                    .map((span) => $(span).text());

                const item: DataItem = {
                    title: $('h1').text(),
                    link,
                    description: $prose.html(),
                    pubDate: parseDate(article.datePublished),
                    author: graph.find((node) => node['@id'] === article.author['@id'])?.name,
                    category: categories.length > 0 ? categories : undefined,
                    image: $('meta[property="og:image"]').attr('content'),
                };
                return item;
            }),
        { concurrency: 5 }
    );

    return {
        title: $('title').text(),
        description: $('meta[name="description"]').attr('content'),
        link: blogUrl,
        language,
        item: items,
    };
}

export const route: Route = {
    path: '/blog/:lang?',
    name: 'Blog',
    url: 'minimax.io/blog',
    example: '/minimax/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    parameters: {
        lang: LANG_PARAM_EN,
    },
    description: 'Full-text official blog and research articles from MiniMax (`minimax.io/blog` by default, or `minimax.cn/blog` with `zh-CN`). Supports the common `limit` parameter.',
    zh: {
        name: '博客',
        parameters: {
            lang: LANG_PARAM_ZH,
        },
        description: '获取 MiniMax 官方博客与技术研究文章全文（默认英文站 `minimax.io/blog`，传入 `zh-CN` 可切换至中文站 `minimax.cn/blog`），支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['minimax.io/blog', 'www.minimax.io/blog', 'minimax.io/blog/:slug', 'www.minimax.io/blog/:slug'],
            target: '/blog',
        },
        {
            source: ['minimax.cn/blog', 'www.minimax.cn/blog', 'minimax.cn/blog/:slug', 'www.minimax.cn/blog/:slug'],
            target: '/blog/zh-CN',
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
