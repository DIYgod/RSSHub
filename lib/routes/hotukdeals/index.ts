import { load } from 'cheerio';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { getItems, rootUrl } from './utils';

export const route: Route = {
    path: '/:type',
    categories: ['shopping'],
    example: '/hotukdeals/hot',
    parameters: { type: 'should be one of highlights, hot, new' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'thread',
    maintainers: ['DIYgod'],
    handler,
};

async function handler(ctx) {
    let type = ctx.req.param('type');
    if (!['highlights', 'hot', 'new'].includes(type)) {
        throw new InvalidParameterError('Invalid type: expected highlights, hot, or new.');
    }
    if (type === 'highlights') {
        type = '';
    }

    const link = `${rootUrl}/${type}`;
    const response = await ofetch(link);

    return {
        title: `hotukdeals ${type}`,
        link,
        item: await getItems(load(response)),
    };
}
