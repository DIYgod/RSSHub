import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, Route } from '@/types';
import { ViewType } from '@/types';

import { extractMiniCards, processWithWp, rootUrl } from './utils';

export const route: Route = {
    path: '/collections/:type',
    view: ViewType.Articles,
    categories: ['programming'],
    example: '/css-tricks/collections/2',
    parameters: {
        type: {
            description: 'Collection Type',
            options: [
                { value: '3', label: 'Latest CSS Guides' },
                { value: '2', label: 'Fresh From the Almanac' },
                { value: '4', label: 'Classic Tricks' },
            ],
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            title: 'Fresh From the Almanac',
            source: ['css-tricks.com/'],
            target: '/collections/2',
        },
        {
            title: 'CSS Guides',
            source: ['css-tricks.com/'],
            target: '/collections/3',
        },
        {
            title: 'Classic Tricks',
            source: ['css-tricks.com/'],
            target: '/collections/4',
        },
    ],
    name: 'CSS Guides',
    maintainers: ['Rjnishant530'],
    handler,
};

// ids of the section headings on the home page
const headings = {
    '2': 'fresh-from-the-almanac',
    '3': 'css-guides',
    '4': 'classic-tricks',
};

async function handler(ctx): Promise<Data> {
    const paramType = ctx.req.param('type');
    const type = paramType === '1' ? '2' : paramType;
    if (!Object.hasOwn(headings, type)) {
        throw new InvalidParameterError(`Unknown collection type: ${paramType}. Use 2 (Almanac), 3 (CSS Guides), or 4 (Classic Tricks).`);
    }
    const baseSelector = `div.post-slider:has(#${headings[type]})`;
    const titleSelector = `${baseSelector}>div.post-slider-header.header-card > h2`;
    const descSelector = `${baseSelector}>div.post-slider-header.header-card > p`;
    const cardselector = `${baseSelector} article.mini-card.module.module-article`;

    const { title, description, cards } = await extractMiniCards(cardselector, titleSelector, descSelector);
    const items = await processWithWp(cards, true);
    return {
        title: title || 'Fresh From the Almanac',
        description: description || 'Properties, selectors, rules, and functions!',
        link: rootUrl,
        item: items,
        language: 'en',
        logo: `${rootUrl}/favicon.ico`,
        icon: `${rootUrl}/favicon.ico`,
    };
}
