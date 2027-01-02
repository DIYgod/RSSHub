import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';
import { finishArticleItem, WeChatMpError } from '@/utils/wechat-mp';

export const route: Route = {
    path: '/uae/:id',
    categories: ['university'],
    example: '/hrbeu/uae/xwdt',
    parameters: { id: '栏目编号，在 `URL` 中获取，如果有多级编号，将 `/` 替换为 `-`。' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['uae.hrbeu.edu.cn/xwdt.htm'],
            target: '/uae/xwdt',
        },
        {
            source: ['uae.hrbeu.edu.cn/tzgg.htm'],
            target: '/uae/tzgg',
        },
        {
            source: ['uae.hrbeu.edu.cn/kxyj/kykx.htm'],
            target: '/uae/kxyj-kykx',
        },
    ],
    name: '水声工程学院',
    maintainers: ['Derekmini'],
    handler,
    description: `| 新闻动态 | 通知公告 | 科学研究 / 科研快讯 |
| :------: | :------: | :-----------------: |
|   xwdt   |   tzgg   |      kxyj-kykx      |`,
};

async function handler(ctx) {
    const id = ctx.req.param('id').replaceAll('-', '/');
    const host = 'http://uae.hrbeu.edu.cn';
    const url = `${host}/${id}.htm`;

    const response = await got(url);

    const $ = load(response.data);
    const title = $('h2.m-t2').text();
    const items = $('ul.m-list5 > li, ul.m-list6 > li')
        .toArray()
        .map((item): DataItem => {
            const title = $(item).find('a').attr('title');
            const link = new URL($(item).find('a').attr('href')!, url).href;
            const dateText = $(item)
                .find('div.date')
                .text()
                .replaceAll(/\s/g, '')
                .replaceAll(/(.*)\/(.*)/g, '$2-$1');
            const pubDate = parseDate(dateText, 8);
            return {
                title: title!,
                pubDate,
                link,
            };
        });

    const item = await pMap(
        items,
        async (item) => {
            try {
                return await cache.tryGet(item.link!, async () => {
                    if (new URL(item.link!).hostname === 'uae.hrbeu.edu.cn') {
                        const resp = await got(item.link);
                        const $1 = load(resp.data);
                        item.description = $1('div.v_news_content').html();
                    } else if (new URL(item.link!).hostname === 'news.hrbeu.edu.cn') {
                        const resp = await got(item.link);
                        const $1 = load(resp.data);
                        item.description = $1('div#print').html();
                    } else if (new URL(item.link!).hostname === 'mp.weixin.qq.com') {
                        await finishArticleItem(item);
                    } else {
                        item.description = '本文需跳转，请点击标题后阅读';
                    }
                    return item;
                });
            } catch (error) {
                // keep the list entry when the WeChat article has been removed
                if (error instanceof WeChatMpError) {
                    return item;
                }
                throw error;
            }
        },
        { concurrency: 3 }
    );

    return {
        title: `水声工程学院 - ${title}`,
        link: url,
        item,
    };
}
