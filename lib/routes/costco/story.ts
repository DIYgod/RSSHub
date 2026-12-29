import type { Context } from 'hono';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { cnBaseUrl } from './utils';

export const route: Route = {
    path: '/cn/story',
    categories: ['shopping'],
    example: '/costco/cn/story',
    radar: [
        {
            source: ['www.costco.com.cn/'],
        },
    ],
    name: '品牌故事',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.costco.com.cn/#/company/story/list',
};

async function handler(ctx: Context) {
    const limit = Number(ctx.req.query('limit') ?? '20');

    const response = await ofetch(`${cnBaseUrl}/api/em-costco/pub/get-web-content/ppgs`);

    const items = await Promise.all(
        response.data.slice(0, limit).map((item) => {
            const link = `${cnBaseUrl}/#/company/story/detail/${item.serialNumber}`;

            return cache.tryGet(link, async () => {
                const response = await ofetch(`${cnBaseUrl}/api/em-costco/pub/get-ppgs-detail/${item.serialNumber}`);

                return {
                    title: item.title,
                    link,
                    description: response.data.content,
                    pubDate: parseDate(item.updateTime),
                    image: item.picture,
                };
            });
        })
    );

    return {
        title: '品牌故事 - Costco',
        link: `${cnBaseUrl}/#/company/story/list`,
        image: `${cnBaseUrl}/static/favicon.ico`,
        item: items as DataItem[],
    };
}
