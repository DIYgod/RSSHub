import type { Context } from 'hono';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/market-monitor',
    categories: ['finance'],
    example: '/amis-outlook/market-monitor',
    radar: [
        {
            source: ['www.amis-outlook.org/market-monitor'],
        },
    ],
    name: 'Market Monitor Archive',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.amis-outlook.org/market-monitor',
};

async function handler(ctx: Context) {
    const response = await ofetch('https://www.amis-outlook.org/content/api/links', {
        query: {
            'filters[pageType]': 'market_monitor_download',
            'filters[displayUrlText][$ne]': 'current',
            'filters[media][id][$notNull]': true,
            sort: 'createdAt:desc',
            populate: 'media',
            'pagination[pageSize]': ctx.req.query('limit') ?? 30,
        },
    });

    const items = response.data.map((item) => ({
        title: item.text,
        link: item.media.url,
        pubDate: parseDate(item.text.split(' - ', 2)[1], 'MMMM YYYY'),
        enclosure_url: item.media.url,
        enclosure_type: item.media.mime,
        enclosure_length: Math.round(item.media.size * 1000),
    }));

    return {
        title: 'Market Monitor - AMIS',
        link: 'https://www.amis-outlook.org/market-monitor',
        item: items,
    };
}
