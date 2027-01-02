import { load } from 'cheerio';
import type { Context } from 'hono';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { baseUrl, categoryParameter, parseItems } from './utils';

export const route: Route = {
    path: '/top/:category?/:period?',
    categories: ['multimedia'],
    example: '/uindex/top/1',
    parameters: {
        category: categoryParameter,
        period: {
            description: 'Time range in which the torrents were added',
            default: '7d',
            options: [
                { value: '24h', label: '24 hours' },
                { value: '7d', label: '7 days' },
                { value: '30d', label: '30 days' },
                { value: '3m', label: '3 months' },
                { value: '6m', label: '6 months' },
                { value: '1y', label: '1 year' },
                { value: 'all', label: 'All time' },
            ],
        },
    },
    features: {
        supportBT: true,
        nsfw: true,
    },
    radar: [
        {
            source: ['uindex.org/top.php'],
            target: (_, url) => {
                const { searchParams } = new URL(url);
                return `/uindex/top/${searchParams.get('c') ?? '0'}/${searchParams.get('t') ?? '7d'}`;
            },
        },
    ],
    name: 'Top 100',
    maintainers: ['TonyRL'],
    handler,
    url: 'uindex.org/top.php',
};

async function handler(ctx: Context) {
    const { category = '0', period = '7d' } = ctx.req.param();
    const link = `${baseUrl}/top.php?${new URLSearchParams({ c: category, t: period })}`;

    const response = await ofetch(link);
    const $ = load(response);

    return {
        title: $('head title').text(),
        description: $('.tp-lede').text(),
        link,
        image: `${baseUrl}/images/apple-touch-icon.png`,
        item: parseItems($, category),
    };
}
