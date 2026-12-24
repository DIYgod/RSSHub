import { load } from 'cheerio';

import type { Route } from '@/types';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/versions',
    categories: ['program-update'],
    example: '/zotero/versions',
    parameters: {},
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
            source: ['zotero.org/', 'zotero.org/support/changelog'],
        },
    ],
    name: 'Version History',
    maintainers: ['jasongzy'],
    handler,
    url: 'zotero.org/',
};

async function handler() {
    const url = 'https://www.zotero.org/support/changelog';
    const response = await got(url);
    const data = response.data;
    const $ = load(data);
    const list = $('h2');

    return {
        title: 'Zotero - Version History',
        link: url,
        item: list.toArray().map((item) => {
            const $item = $(item);
            const dateMatch = $($item)
                .text()
                .match(/\((.*)\)/);
            const date = dateMatch?.[1];
            return {
                title: $item.text(),
                description: $item
                    .nextUntil('h2')
                    .toArray()
                    .map((element) => $.html(element))
                    .join(''),
                ...(date && { pubDate: parseDate(date, 'MMMM D, YYYY') }),
                link: url + '#' + $item.attr('id'),
            };
        }),
    };
}
