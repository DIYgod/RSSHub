import { load } from 'cheerio';
import type { Context } from 'hono';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/jcyj/:category?',
    categories: ['government'],
    example: '/nahs/jcyj/gdsc',
    parameters: { category: '分类，见下表，默认为各地信息和市场动态' },
    radar: [
        {
            source: ['www.nahs.org.cn/jcyj/:category/'],
            target: '/jcyj/:category',
        },
    ],
    name: '监测预警',
    maintainers: ['pseudoyu'],
    description: `| 各地信息和市场动态 | 价格行情 | 生产形势 | 工作信息 | 国际生产和贸易 |
| ------------------ | -------- | -------- | -------- | -------------- |
| gdsc               | jghq     | scxs     | jcgz     | gwsc           |`,
    handler,
};

async function handler(ctx: Context) {
    const { category = 'gdsc' } = ctx.req.param();

    const currentUrl = `https://www.nahs.org.cn/jcyj/${category}/`;

    const response = await ofetch(currentUrl);
    const $ = load(response);

    const list: DataItem[] = $('.list_ul li')
        .toArray()
        .map((item) => {
            const $item = $(item);
            const $link = $item.find('a');

            return {
                title: $link.attr('title') || $link.text(),
                link: new URL($link.attr('href')!, currentUrl).href,
                pubDate: parseDate($item.find('span').text(), 'YYYY-MM-DD', 8),
            };
        });

    const items = await Promise.all(
        list.map((item) =>
            cache.tryGet(item.link!, async () => {
                const detailResponse = await ofetch(item.link!);
                const content = load(detailResponse);

                item.author = content('meta[name="source"]').attr('content');
                item.description = content('.TRS_Editor').html();

                return item;
            })
        )
    );

    return {
        title: `${$('.content_title').first().text().trim()} - 全国畜牧总站`,
        link: currentUrl,
        item: items,
    };
}
