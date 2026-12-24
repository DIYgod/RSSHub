import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';

import got, { parseCampusDate } from './utils';

const baseTitle = 'NUIST ESE（南信大环科院）';
const baseUrl = 'https://sese.nuist.edu.cn';

export const route: Route = {
    path: '/sese/:category?',
    categories: ['university'],
    example: '/nuist/sese/tzgg',
    parameters: { category: '默认为通知公告' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'NUIST ESE（南信大环科院）',
    maintainers: ['gylidian'],
    handler,
    description: `| 通知公告 | 学院动态 | 学术动态 | 学生工作 | 研究生教育 | 本科生教育 |
| -------- | -------- | -------- | -------- | ---------- | ---------- |
| tzgg     | xydt     | xsdt     | xsgz     | yjsjy      | bksjy      |`,
};

const categories = {
    tzgg: 'tzgg',
    xydt: 'index/xydt',
    xsdt: 'xsdt',
    xsgz: 'rcpy/xsgz1',
    yjsjy: 'rcpy/yjsjy1',
    bksjy: 'rcpy/bksjy',
};

async function handler(ctx) {
    const { category = 'tzgg' } = ctx.req.param();
    if (!Object.hasOwn(categories, category)) {
        throw new InvalidParameterError(`Unknown category: ${category}. Choose ${Object.keys(categories).join(', ')}.`);
    }
    const link = `${baseUrl}/${categories[category]}.htm`;

    const response = await got(link);
    const $ = load(response.data);
    const list = $('.text-list li')
        .toArray()
        .map((item): DataItem & { link: string } => {
            const $item = $(item);
            return {
                title: $item.find('a').text(),
                link: new URL($item.find('a').attr('href')!, link).href,
                pubDate: parseCampusDate($item.find('.dat').text()),
            };
        });

    const items = await pMap(
        list,
        async (item) => ({
            ...item,
            ...(await cache.tryGet(item.link + ':content', async () => {
                const response = await got(item.link);
                const $ = load(response.data);
                return { description: $('[id^="vsb_content"]').html() };
            })),
        }),
        { concurrency: 3 }
    );

    return {
        title: baseTitle + '：' + $('.position h3').text().trim(),
        description: $('meta[name=description]').attr('content'),
        link,
        item: items,
    };
}
