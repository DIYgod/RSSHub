import { load } from 'cheerio';

import type { Route } from '@/types';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/newest',
    categories: ['programming'],
    example: '/blogread/newest',
    radar: [
        {
            source: ['blogread.cn/it/newest'],
        },
    ],
    name: '最新文章',
    maintainers: ['fashioncj'],
    handler,
};

async function handler() {
    const url = 'https://blogread.cn/it/newest';
    const response = await got({
        method: 'get',
        url,
    });
    const $ = load(response.data);
    const resultItem = $('article.br-card')
        .toArray()
        .map((elem) => {
            const $elem = $(elem);
            const $link = $elem.find('.br-card-title a');
            const date = $elem.find('.br-meta time').attr('datetime');
            return {
                title: $link.text(),
                description: $elem.find('.br-summary').html(),
                link: new URL($link.attr('href')!, url).href,
                author: $elem.find('.br-meta a[href*="/channel/"]').text(),
                category: $elem
                    .find('.br-meta a[href*="/category/"]')
                    .toArray()
                    .map((a) => $(a).text()),
                pubDate: date ? parseDate(date, 'YYYY-MM-DD', 8) : undefined,
            };
        });
    return {
        title: 'IT博客技术大学习',
        link: url,
        item: resultItem,
    };
}
