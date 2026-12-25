import { load } from 'cheerio';

import type { Route } from '@/types';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/search/:params',
    categories: ['game'],
    example: '/steam/search/sort_by=Released_DESC&tags=492&category1=10&os=linux',
    parameters: { params: 'Query parameters for a Steam Store search.' },
    radar: [
        {
            source: ['store.steampowered.com', 'store.steampowered.com/search/:params'],
        },
    ],
    name: 'Store Search',
    maintainers: ['moppman'],
    handler,
};

async function handler(ctx) {
    const query = new URLSearchParams(ctx.req.param('params'));
    if (query.has('page')) {
        query.set('page', '1');
    }
    if (query.has('start')) {
        query.set('start', '0');
    }
    const { data: html } = await got('https://store.steampowered.com/search/', {
        searchParams: query,
    });
    const $ = load(html);
    return {
        title: 'Steam search result',
        description: `Query: ${query.toString()}`,
        link: /g_strUnfilteredURL\s=\s'(.*)'/.exec(html)![1],
        item: $('#search_result_container a')
            .toArray()
            .map((a) => {
                const $el = $(a);
                const isBundle = !!$el.attr('data-ds-bundle-data');
                const isDiscounted = $el.find('.discount_original_price').length > 0;
                const hasReview = $el.find('.search_review_summary').length > 0;

                let desc = '';
                if (isBundle) {
                    const bundle = JSON.parse($el.attr('data-ds-bundle-data')!);
                    desc += 'Bundle\n';
                    if (bundle.m_bRestrictGifting) {
                        desc += 'Restrict gifting\n';
                    }
                    desc += `Items count: ${bundle.m_rgItems.length}\n`;
                }
                if (isDiscounted) {
                    desc += `Discount: ${$el.find('.discount_pct').text()}\n`;
                    desc += `Original price: ${$el.find('.discount_original_price').text()}\n`;
                    desc += `Discounted price: ${$el.find('.discount_final_price').text()}\n`;
                } else {
                    desc += `Price: ${$el.find('.discount_final_price').text()}\n`;
                }
                if (hasReview) {
                    desc += $el.find('.search_review_summary').attr('data-tooltip-html');
                }
                const releaseDate = $el.find('.search_released').text().trim();
                return {
                    // Steam writes the day or the month first depending on the region of the request
                    pubDate: /^(?:\d{1,2} [A-Z]{3}|[A-Z]{3} \d{1,2}), \d{4}$/i.test(releaseDate) ? parseDate(releaseDate, ['D MMM, YYYY', 'MMM D, YYYY'], 0) : undefined,
                    title: $el.find('span.title').text(),
                    link: $el.attr('href'),
                    // The link carries the position in the list, which changes as newer results arrive.
                    guid: $el.attr('data-ds-itemkey'),
                    description: desc.replaceAll('\n', '<br>'),
                    media: {
                        thumbnail: {
                            url: $el.find('.search_capsule img').attr('src')!,
                        },
                    },
                };
            })
            .filter((it) => it.title),
    };
}
