import { load } from 'cheerio';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { getItems, rootUrl } from './utils';

export const route: Route = {
    path: '/tag/:tag/:sort?',
    categories: ['shopping'],
    example: '/hotukdeals/tag/flight',
    parameters: {
        tag: 'Tag, can be found in URL, e.g. `flight` for `https://www.hotukdeals.com/tag/flight`',
        sort: {
            description: 'Sort order',
            default: 'new',
            options: [
                { value: 'new', label: 'Most recent' },
                { value: 'temp', label: 'Hottest' },
                { value: 'highest_price', label: 'Highest price' },
                { value: 'lowest_price', label: 'Lowest price' },
                { value: 'discussion', label: 'Recently commented' },
            ],
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.hotukdeals.com/tag/:tag'],
            target: '/tag/:tag',
        },
    ],
    name: 'Tag',
    maintainers: ['zhgqthomas'],
    handler,
    url: 'www.hotukdeals.com',
};

async function handler(ctx) {
    const { tag, sort = 'new' } = ctx.req.param();
    const link = `${rootUrl}/tag/${tag}`;

    const response = await ofetch.raw<string>(`${link}?sortBy=${sort}`);
    if (new URL(response.url).pathname !== `/tag/${tag}`) {
        throw new Error(`Tag "${tag}" does not exist on hotukdeals`);
    }

    return {
        title: `hotukdeals - ${tag}`,
        link,
        item: await getItems(load(response._data ?? '')),
    };
}
