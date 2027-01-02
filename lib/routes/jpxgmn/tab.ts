import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { getArticleDesc, getOriginUrl } from './utils';

export const route: Route = {
    path: '/tab/:tab?',
    categories: ['picture'],
    example: '/jpxgmn/tab',
    parameters: { tab: '分类，默认为`top`，包括`top`、`new`、`hot`，以及[源网站](http://www.jpxgmn.com/)所包含的其他相对路径，比如`Xiuren`、`XiaoYu`等' },
    radar: [
        {
            source: ['mei5.vip/:tab'],
            target: '/tab/:tab',
        },
    ],
    name: '分类',
    maintainers: ['Urabartin'],
    handler,
    features: {
        nsfw: true,
    },
};

async function handler(ctx) {
    const { tab = 'top' } = ctx.req.param();
    const isSpecial = ['new', 'top', 'hot'].includes(tab);
    const tabUrl = `${await getOriginUrl()}/${tab}` + (isSpecial ? '.html' : '/');
    const response = await ofetch.raw(tabUrl);
    const baseUrl = new URL(response.url).origin;
    const $ = load(response._data);
    const topTitle = $('div.toptip > a').get(1);
    let feedTitle = $('title').text();
    if (isSpecial) {
        feedTitle = feedTitle.split('_', 2)[1];
    } else if (topTitle) {
        feedTitle = $(topTitle).text();
    }
    const items = $('div.related_posts ul > li')
        .slice(0, getRouteLimit(ctx, 10))
        .toArray()
        .map((item): DataItem => ({
            title: $(item).find('a span').text(),
            link: new URL($(item).find('a').attr('href')!, baseUrl).href,
            pubDate: parseDate($(item).find('footer span').first().text()),
        }));
    return {
        title: `极品性感美女 - ${feedTitle}`,
        link: response.url,
        item: await pMap(
            items,
            async (item) => ({
                ...item,
                description: await cache.tryGet(`jpxgmn:article:${item.link}`, () => getArticleDesc(item.link)),
            }),
            { concurrency: 3 }
        ),
    };
}
