import { load } from 'cheerio';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';
import { isValidHost } from '@/utils/valid-host';

const host = 'https://support.apple.com/';

export const route: Route = {
    path: '/exchange_repair/:country?',
    categories: ['other'],
    example: '/apple/exchange_repair',
    parameters: { country: 'Apple Support locale, for example `zh-cn` or `en-us`. Country aliases `cn` and `us` are also supported. United States by default.' },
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
            source: ['support.apple.com/:country/service-programs'],
            target: '/exchange_repair/:country',
        },
    ],
    name: 'Exchange and Repair Extension Programs',
    maintainers: ['metowolf', 'HenryQW', 'kt286'],
    handler,
};

async function handler(ctx) {
    const country = ctx.req.param('country') ?? '';
    if (country && !isValidHost(country)) {
        throw new InvalidParameterError('Invalid country');
    }

    const language = country === 'cn' ? 'zh-cn' : country === 'us' ? 'en-us' : country;
    const link = new URL(`${language}/service-programs`, host).href;

    const response = await got(link);
    const $ = load(response.data);
    const list = $('section.as-container-column')
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);
            const a = $item.find('.icon-chevronright').parent();
            return {
                title: a.text(),
                link: new URL(a.attr('href')!, host).href,
                // Day-first before month-first: 'MMMM D, YYYY' also matches '13 June 2025' and reads the day as 3.
                pubDate: parseDate($item.find('.note').text(), ['D MMMM YYYY', 'MMMM D, YYYY', 'YYYY 年 M 月 D 日']),
            };
        });

    const out = await Promise.all(
        list.map((item) =>
            cache.tryGet(item.link!, async () => {
                const response = await got(item.link);
                const $$ = load(response.data);

                // delete input and dropdown elements
                $$('div.as-sn-lookup-wrapper').remove();
                $$('div.as-dropdown-wrapper').remove();
                item.description = $$('.main').html();

                item.author = 'Apple Inc.';

                return item;
            })
        )
    );

    return {
        title: `Apple - ${$('h1.as-center').text()}`,
        link,
        item: out,
    };
}
