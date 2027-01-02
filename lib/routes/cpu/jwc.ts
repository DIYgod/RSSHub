import { load } from 'cheerio';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { compareDates, parseDate } from '@/utils/time';

export const route: Route = {
    path: '/jwc',
    categories: ['university'],
    example: '/cpu/jwc',
    name: '教务处',
    maintainers: ['kba977'],
    handler,
};

async function handler(ctx): Promise<Data> {
    const baseUrl = 'https://jwc.cpu.edu.cn';
    const url = `${baseUrl}/851/list.htm`;
    const response = await ofetch(url);
    const $ = load(response);

    let list: DataItem[] = $('ul.news_list li.news')
        .slice(0, 10)
        .toArray()
        .map((item) => {
            const $item = $(item);
            const $link = $item.find('.news_title a').last();
            return {
                title: $link.attr('title')!,
                link: new URL($link.attr('href')!, baseUrl).href,
                pubDate: parseDate($item.find('.news_date').text(), 'YYYY.MM.DD', 8),
            };
        });

    const limit = getRouteLimit(ctx);
    if (limit !== undefined) {
        if (ctx.req.query('sorted') !== 'false') {
            list.sort((a, b) => compareDates(b.pubDate, a.pubDate));
        }
        list = list.slice(0, limit);
    }

    const items = await Promise.all(
        list.map((item) =>
            cache.tryGet(item.link!, async () => {
                const detail = await ofetch(item.link!);
                const $ = load(detail);

                item.description = $('div.article').html();

                return item;
            })
        )
    );

    return {
        title: '中国药科大学 - 教务处 | 最新通知',
        link: url,
        item: items,
        description: '中国药科大学 | 教务处',
    };
}
