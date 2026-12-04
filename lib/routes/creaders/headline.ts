import { load } from 'cheerio';
import type { Context } from 'hono';
import iconv from 'iconv-lite';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { compareDates, parseDate } from '@/utils/time';

export const route: Route = {
    path: '/headline',
    categories: ['bbs'],
    example: '/creaders/headline',
    name: '焦点新闻',
    maintainers: ['nczitzk'],
    handler,
};

async function handler(ctx: Context) {
    const currentUrl = 'https://news.creaders.net/headline/';

    const response = await ofetch(currentUrl, { responseType: 'arrayBuffer' });

    const $ = load(iconv.decode(Buffer.from(response), 'gbk'));
    const list: DataItem[] = $('ul.newslist li')
        .toArray()
        .flatMap((item) => {
            const $item = $(item);
            const a = $item.find('a').eq(1);

            const href = a.attr('href') ?? '';
            const link = /^https?:\/\//i.test(href) ? href : a.attr('onclick')?.match(/^newsnlink\(\s*\d+\s*,\s*['"](https?:\/\/[^'"]+)['"]\s*\)/i)?.[1];
            if (!link) {
                return [];
            }

            return {
                title: a.text(),
                link,
                pubDate: parseDate($item.find('time').text(), 8),
            };
        })
        .slice(0, 10);

    const limit = getRouteLimit(ctx, 10);
    const selected = ctx.req.query('sorted') === 'false' ? list : list.toSorted((a, b) => compareDates(b.pubDate, a.pubDate));
    const items = await Promise.all(
        selected.slice(0, limit).map((item) =>
            cache.tryGet(item.link!, async () => {
                const res = await ofetch(item.link!, { responseType: 'arrayBuffer' });
                const content = load(iconv.decode(Buffer.from(res), 'gbk'));

                item.description = content('#newsContent, .diary_content').first().html();

                return item;
            })
        )
    );

    return {
        title: '万维读者 - 焦点新闻',
        link: currentUrl,
        item: items,
    };
}
