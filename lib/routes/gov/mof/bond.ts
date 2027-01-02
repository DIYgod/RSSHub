import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

const domain = 'zwgls.mof.gov.cn';

export const route: Route = {
    path: '/bond/:category?',
    categories: ['government'],
    example: '/gov/mof/bond',
    parameters: { category: '栏目，见下表，默认为工作动态' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '债务管理司',
    maintainers: ['la3rence'],
    handler,
    description: `| 工作动态 | 政策规章 | 业务公告 | 统计数据 |
| -------- | -------- | -------- | -------- |
| gzdt     | zcgz     | ywgg     | tjsj     |`,
};

async function handler(ctx) {
    const { category = 'gzdt' } = ctx.req.param();
    const currentUrl = `https://${domain}/${category}/`;
    const { data: response } = await got(currentUrl);
    const $ = load(response);
    const title = $('title').text();
    const author = $('div.zzName').text();
    const siteName = $('meta[name="SiteName"]').prop('content');
    const description = $('meta[name="ColumnDescription"]').prop('content');
    const indexes = $('ul.liBox li')
        .toArray()
        .map((li): DataItem => {
            const a = $(li).find('a');
            const pubDate = $(li).find('span').text();
            const href = a.prop('href');
            const link = href!.startsWith('http') ? href : new URL(href!, currentUrl).href;
            return {
                title: a.prop('title') ?? '',
                link,
                pubDate: parseDate(pubDate, 8),
            };
        });

    const items = await Promise.all(
        indexes.map((item) =>
            cache.tryGet(item.link!, async () => {
                const { data: detailResponse } = await got(item.link);
                const content = load(detailResponse);
                item.description = content('div.my_conboxzw').html();
                item.author = author;
                return item;
            })
        )
    );

    return {
        item: items,
        title,
        link: currentUrl,
        description: `${description} - ${siteName}`,
        author,
    };
}
