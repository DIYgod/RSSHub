import { load } from 'cheerio';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const baseUrl = 'https://www.nhk.or.jp';
const listUrl = `${baseUrl}/bunken/d/research/kotoba/page/1/`;

export const route: Route = {
    path: '/bunken/kotoba',
    categories: ['traditional-media'],
    example: '/nhk/bunken/kotoba',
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
            source: ['www.nhk.or.jp/bunken/d/research/kotoba/page/:page', 'www.nhk.or.jp/bunken/d/research/kotoba'],
            target: '/bunken/kotoba',
        },
    ],
    name: '放送文化研究所 - ことばの研究',
    maintainers: ['jacksmith3888'],
    handler,
    url: 'www.nhk.or.jp/bunken/d/research/kotoba/page/1/',
};

async function handler() {
    const response = await ofetch(listUrl);
    const $ = load(response);

    const list = $('#loadList > li > a')
        .toArray()
        .map((el) => {
            const $el = $(el);
            // Furigana would otherwise end up inside the title text
            $el.find('rt').remove();
            return {
                title: [$el.find('.txtArea > div').text(), $el.find('.sub').text()].filter(Boolean).join(' '),
                link: new URL(el.attribs.href, baseUrl).href,
                pubDate: parseDate($el.find('.date').text(), 'YYYY年M月D日', 9),
                category: $el.find('.series').text() || undefined,
            };
        });

    const items = await pMap(
        list,
        async (item) => ({
            ...item,
            ...(await cache.tryGet(item.link, async () => {
                const detail = await ofetch(item.link);
                const $detail = load(detail);
                const $body = $detail('#articleBody');
                const author = $body.find('#name').text().trim();
                // On some pages #subArea wraps the whole article, so only its category buttons are dropped
                $body.find('#subArea a.btn, .article__date, #name, .article__subcont, style').remove();
                return { author, description: $body.html() };
            })),
        }),
        { concurrency: 5 }
    );

    return {
        title: `${$('h1.mainCont__ttl').text()} | NHK放送文化研究所`,
        description: $('#lead').text(),
        link: listUrl,
        language: 'ja' as const,
        item: items,
    };
}
