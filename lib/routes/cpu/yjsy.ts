import { load } from 'cheerio';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { replacePlayers } from '@/utils/sudy-cms';
import { compareDates, parseDate } from '@/utils/time';

export const route: Route = {
    path: '/yjsy',
    categories: ['university'],
    example: '/cpu/yjsy',
    name: '研究生院',
    maintainers: ['kba977'],
    handler,
};

async function handler(ctx): Promise<Data> {
    const baseUrl = 'https://yjsy.cpu.edu.cn';
    const url = `${baseUrl}/6335/list.htm`;
    const response = await ofetch(url);
    const $ = load(response);

    let list: DataItem[] = $('ul.news_list li.news')
        .slice(0, 10)
        .toArray()
        .map((item) => {
            const $item = $(item);
            const a = $item.find('.news_title a');
            return {
                title: a.attr('title')!,
                link: new URL(a.attr('href')!, baseUrl).href,
                pubDate: parseDate($item.find('.news_meta').text(), 'YYYY-MM-DD', 8),
            };
        });

    const limit = getRouteLimit(ctx);
    if (limit !== undefined) {
        if (ctx.req.query('sorted') !== 'false') {
            list.sort((a, b) => compareDates(b.pubDate, a.pubDate));
        }
        list = list.slice(0, limit);
    }

    const resultItem = await Promise.all(
        list.map((item) =>
            cache.tryGet(item.link!, async () => {
                const detail = await ofetch(item.link!);
                const $ = load(detail);
                replacePlayers($);

                item.description = $('.wp_articlecontent').html();

                return item;
            })
        )
    );

    return {
        title: '中国药科大学 - 研究生院 | 最新通知',
        link: url,
        item: resultItem,
        description: '中国药科大学 | 研究生院',
    };
}
