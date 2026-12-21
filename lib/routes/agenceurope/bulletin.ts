import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/bulletin/:lang?',
    categories: ['traditional-media'],
    example: '/agenceurope/bulletin',
    parameters: {
        lang: {
            description: 'Language, English by default',
            options: [
                { value: 'en', label: 'English' },
                { value: 'fr', label: 'Français' },
            ],
            default: 'en',
        },
    },
    name: 'Europe Daily Bulletin',
    maintainers: ['pseudoyu'],
    radar: [
        {
            source: ['agenceurope.eu/:lang/bulletin/recent/page/:page'],
            target: '/bulletin/:lang',
        },
    ],
    handler,
};

async function handler(ctx: Context) {
    const lang = ctx.req.param('lang') ?? 'en';
    const rootUrl = 'https://agenceurope.eu';

    const recentUrl = `${rootUrl}/${lang}/bulletin/recent/page/1`;
    const recentResponse = await ofetch(recentUrl);
    const recent = load(recentResponse);
    const currentUrl = new URL(recent('a[href*="/bulletin/sommaire/"]').first().attr('href')!, rootUrl).href;

    const response = await ofetch(currentUrl);
    const $ = load(response);
    const list = $('.sommaireArticle a')
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);
            return {
                title: $item.text().trim(),
                link: new URL($item.attr('href')!, rootUrl).href,
            };
        });

    const items = await pMap(
        list,
        (item) =>
            cache.tryGet(item.link!, async (): Promise<DataItem> => {
                const detailResponse = await ofetch(item.link!);
                const content = load(detailResponse);
                return {
                    ...item,
                    description: content('meta[name="description"]').attr('content'),
                    pubDate: parseDate(content('meta[property="article:published_time"]').attr('content')!),
                    category: [content('meta[property="article:section"]').attr('content'), content('meta[property="article:tag"]').attr('content')].filter((c): c is string => !!c),
                };
            }),
        { concurrency: 3 }
    );

    return {
        title: `${recent('.classRubrique').first().text()} | Agence Europe`,
        link: recentUrl,
        item: items,
    };
}
