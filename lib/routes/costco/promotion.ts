import type { Context } from 'hono';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { cnBaseUrl, renderWarehouses, statusOptions } from './utils';

export const route: Route = {
    path: '/cn/promotion/:status?',
    categories: ['shopping'],
    example: '/costco/cn/promotion',
    parameters: {
        status: {
            description: '优惠状态',
            options: statusOptions,
            default: 'ing',
        },
    },
    radar: [
        {
            source: ['www.costco.com.cn/'],
        },
    ],
    name: '优惠商品',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.costco.com.cn/#/product/promotion',
};

async function handler(ctx: Context) {
    const { status = 'ing' } = ctx.req.param();

    const response = await ofetch(`${cnBaseUrl}/api/em-costco/product/v2/promotion-product-page`, {
        method: 'POST',
        body: {
            data: {
                page: 1,
                size: 9999,
                promotionTime: status,
                warehouseSerialNumber: '',
            },
        },
    });

    const items = await Promise.all(
        (response.data.dataList ?? []).map((item) => {
            const link = `${cnBaseUrl}/#/product/detail/promotion/${item.id}`;

            return cache.tryGet(link, async () => {
                const { data } = await ofetch(`${cnBaseUrl}/api/em-costco/product/v2/promotion-product-detail`, {
                    method: 'POST',
                    body: {
                        data: { id: item.id },
                    },
                });

                return {
                    title: `${item.brand} ${item.title}`.trim(),
                    link,
                    description:
                        `<img src="${item.pcImagePath}">` +
                        `<p>${item.spec}</p>` +
                        `<p>${item.promotionContent}: <span style="color: #cf1d2e">¥${item.salesPrice}</span> <del>¥${item.originalPrice}</del></p>` +
                        `<p>${item.productFeatures.replaceAll('\n', '<br>')}</p>` +
                        item.content +
                        renderWarehouses(data.houseList),
                    pubDate: parseDate(Math.min(...data.houseList.map((warehouse) => warehouse.startTime))),
                    category: [item.promotionTag],
                };
            });
        })
    );

    return {
        title: `优惠商品 - ${statusOptions.find((option) => option.value === status)?.label} - Costco`,
        link: `${cnBaseUrl}/#/product/promotion`,
        image: `${cnBaseUrl}/static/favicon.ico`,
        item: items as DataItem[],
        allowEmpty: true,
    };
}
