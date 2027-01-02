import type { CheerioAPI } from 'cheerio';

import { parseDate } from '@/utils/time';

export const baseUrl = 'https://uindex.org';

const categories = new Map([
    ['0', 'All'],
    ['1', 'Movies'],
    ['2', 'TV'],
    ['3', 'Games'],
    ['4', 'Music'],
    ['5', 'Apps'],
    ['6', 'XXX'],
    ['7', 'Anime'],
    ['8', 'Other'],
]);

export const categoryParameter = {
    description: 'Category',
    default: '0',
    options: Array.from(categories, ([value, label]) => ({ value, label })),
};

export const parseItems = ($: CheerioAPI, category: string) =>
    $('.uk-table tbody tr')
        .toArray()
        .map((item) => {
            const $item = $(item);
            const a = $item.find('.uk-link');
            return {
                title: a.text(),
                link: new URL(a.attr('href')!, baseUrl).href,
                description: `Size: ${$item.find('.c-size').text()}<br>Seeders: ${$item.find('.c-seed').text()}<br>Leechers: ${$item.find('.c-leech').text()}`,
                pubDate: parseDate($item.find('.c-age time').attr('datetime')!),
                category: [$item.find('.c-cat').text() || categories.get(category)!],
                enclosure_url: $item.find('.uk-mag').attr('href'),
                enclosure_type: 'application/x-bittorrent',
            };
        });
