import { load } from 'cheerio';
import type { Context } from 'hono';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/weekly',
    categories: ['finance'],
    example: '/feedtrade/weekly',
    radar: [
        {
            source: ['www.feedtrade.com.cn/module/subscription/web/project/index'],
            target: '/weekly',
        },
    ],
    name: '饲料周报',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.feedtrade.com.cn/module/subscription/web/project/index?project_id=1',
};

async function handler(ctx: Context) {
    const baseUrl = 'https://www.feedtrade.com.cn';
    const link = `${baseUrl}/module/subscription/web/project/index?project_id=1`;

    const response = await ofetch(link);
    const $ = load(response);

    const list = $('.suk-grid > div')
        .toArray()
        .slice(0, Number(ctx.req.query('limit') ?? '10'))
        .map((item): DataItem => {
            const $item = $(item);
            const url = new URL($item.find('a').attr('href')!, baseUrl);
            return {
                title: $item.find('dt').text(),
                link: url.href,
                pubDate: parseDate($item.find('dd').last().text(), '[发行时间：]YYYY-MM-DD', 8),
                enclosure_url: `${baseUrl}/module/subscription/web/periodical/pdf?project_id=1&periodical_id=${url.searchParams.get('periodical_id')}&down=1`,
                enclosure_type: 'application/pdf',
            };
        });

    const items = await Promise.all(
        list.map((item) =>
            cache.tryGet(item.link!, async () => {
                const response = await ofetch(item.link!.replace('/periodical?', '/periodical/book?'));
                const $ = load(response);

                $('.sj-book .body')
                    .contents()
                    .filter((_, node) => node.type === 'text')
                    .remove();
                $('.content-title-last, .content-text-last').after('<br>');
                $('.content-title, .content-title-last').replaceWith((_, el) => `<b>${$(el).html()}</b>`);
                $('.content-text, .content-text-last').replaceWith((_, el) => $(el).html()!);

                item.description = $('.sj-book .body')
                    .toArray()
                    .map((body) => $(body).html())
                    .join('')
                    .replaceAll(/\s+/g, ' ');
                return item;
            })
        )
    );

    return {
        title: `${$('.suk-panel-box > .suk-panel-title').text().trim()} - 中国饲料行业信息网`,
        description: $('.suk-panel-badge ~ p').text(),
        link,
        image: `${baseUrl}/favicon.ico`,
        item: items,
    };
}
