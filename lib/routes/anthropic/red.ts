import type { Route } from '@/types';
import { getRouteLimit } from '@/utils/route-limit';

import { getResearchItems } from './utils';

export const route: Route = {
    path: '/red',
    categories: ['programming'],
    example: '/anthropic/red',
    radar: [
        {
            source: ['www.anthropic.com/research/team/frontier-red-team', 'red.anthropic.com'],
        },
    ],
    name: 'Frontier Red Team',
    maintainers: ['shoeper'],
    handler,
    url: 'www.anthropic.com/research/team/frontier-red-team',
};

async function handler(ctx) {
    const link = 'https://www.anthropic.com/research/team/frontier-red-team';
    const items = await getResearchItems(link, getRouteLimit(ctx, 20));

    return {
        title: 'Anthropic Frontier Red Team',
        link,
        image: 'https://www.anthropic.com/favicon.ico',
        item: items,
    };
}
