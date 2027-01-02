import type { Route } from '@/types';
import { getRouteLimit } from '@/utils/route-limit';

import { getResearchItems } from './utils';

export const route: Route = {
    path: '/research',
    categories: ['programming'],
    example: '/anthropic/research',
    parameters: {},
    radar: [
        {
            source: ['www.anthropic.com/research', 'www.anthropic.com'],
        },
    ],
    name: 'Research',
    maintainers: ['ttttmr'],
    handler,
    url: 'www.anthropic.com/research',
};

async function handler(ctx) {
    const link = 'https://www.anthropic.com/research';
    const items = await getResearchItems(link, getRouteLimit(ctx, 20));

    return {
        title: 'Anthropic Research',
        link,
        description: 'Latest research from Anthropic',
        item: items,
    };
}
