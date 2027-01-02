import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { replacePlayers } from '@/utils/sudy-cms';
import { parseDate } from '@/utils/time';
import { finishArticleItem } from '@/utils/wechat-mp';

const host = 'https://jwc.njupt.edu.cn';

const map = {
    notice: '/1594',
    news: '/1596',
};

export const route: Route = {
    path: '/jwc/:type?',
    categories: ['university'],
    example: '/njupt/jwc/notice',
    parameters: { type: '默认为 `notice`' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '教务处通知与新闻',
    maintainers: ['shaoye'],
    handler,
    description: `| 通知公告 | 教务快讯 |
| -------- | -------- |
| notice   | news     |`,
};

async function handler(ctx) {
    const type = ctx.req.param('type') ?? 'notice';
    if (!Object.hasOwn(map, type)) {
        throw new InvalidParameterError('Unsupported type. Use notice or news.');
    }
    const link = host + map[type] + '/list.htm';
    const response = await got({
        method: 'get',
        url: link,
    });
    const $ = load(response.data);

    const list = $('.news_list li')
        .toArray()
        .map((item): DataItem & { link: string } => {
            const $item = $(item);

            return {
                title: $item.find('.news_title').text(),
                link: new URL($item.find('a').attr('href')!, host).href,
                pubDate: parseDate($item.find('.news_meta').text(), 8),
            };
        });

    const items = await pMap(
        list,
        (item) => {
            if (new URL(item.link).host === 'mp.weixin.qq.com') {
                return finishArticleItem({ ...item, guid: item.link });
            }

            return cache.tryGet(item.link, async () => {
                const detailResponse = await got(item.link);
                const $ = load(detailResponse.data);
                replacePlayers($);
                item.description = $('.wp_articlecontent').html() ?? '该通知无法直接预览，请点击原文链接查看';
                return item;
            });
        },
        { concurrency: 6 }
    );

    return {
        title: `南京邮电大学 -- ${type === 'news' ? '教务快讯' : '通知公告'}`,
        link,
        item: items,
    };
}
