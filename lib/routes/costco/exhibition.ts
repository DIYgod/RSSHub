import type { Context } from 'hono';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { cnBaseUrl, renderWarehouses, statusOptions } from './utils';

export const route: Route = {
    path: '/cn/exhibition/:status?',
    categories: ['shopping'],
    example: '/costco/cn/exhibition',
    parameters: {
        status: {
            description: '活动状态',
            options: statusOptions,
            default: 'ing',
        },
    },
    radar: [
        {
            source: ['www.costco.com.cn/'],
        },
    ],
    name: '商品特展',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.costco.com.cn/#/product/exhibition',
};

async function handler(ctx: Context) {
    const { status = 'ing' } = ctx.req.param();

    const response = await ofetch(`${cnBaseUrl}/api/em-costco/product/v2/special-show-page`, {
        method: 'POST',
        body: {
            data: {
                page: 1,
                size: 999,
                promotionTime: status,
                warehouseSerialNumber: '',
            },
        },
    });

    const items = (response.data.dataList ?? []).map((item) => ({
        title: item.name,
        link: `${cnBaseUrl}/#/product/detail/exhibition/${item.id}`,
        description: `<img src="${item.pcImagePath}">${item.showContent}${renderWarehouses(item.list)}`,
        pubDate: parseDate(Math.min(...item.list.map((warehouse) => warehouse.startTime))),
    }));

    return {
        title: `商品特展 - ${statusOptions.find((option) => option.value === status)?.label} - Costco`,
        link: `${cnBaseUrl}/#/product/exhibition`,
        image: `${cnBaseUrl}/static/favicon.ico`,
        item: items,
        allowEmpty: true,
    };
}
