import { load } from 'cheerio';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.thecover.cn';

export const route: Route = {
    path: '/channel/:id?',
    categories: ['new-media'],
    example: '/thecover/channel/3560',
    parameters: { id: '对应id,可在频道链接中获取，默认为1' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '频道',
    maintainers: ['yuxinliu-alex'],
    handler,
    description: `| 国内 | 国际 | 四川 | 财经 | 新经济 | 文娱 | 体育 | 教育 | 健康 | 生活 | 真相 | 绵阳科技城 | 封面视频 |
| ---- | ---- | ---- | ---- | ------ | ---- | ---- | ---- | ---- | ---- | ---- | ---------- | -------- |
| 1    | 3686 | 3560 | 53   | 4      | 12   | 3689 | 3898 | 56   | 4095 | 3909 | 4015       | 4090     |`,
};

async function handler(ctx): Promise<Data> {
    const id = ctx.req.param('id') ?? '1';
    const targetUrl = rootUrl + `/channel_${id}`;
    const resp = await got({
        method: 'get',
        url: targetUrl,
    });
    const $ = load(resp.data);
    const list = $('a.link-to-article')
        .toArray()
        .filter((item) => $(item).attr('href')!.startsWith('/'))
        .map((item): DataItem => ({
            link: rootUrl + $(item).attr('href'),
            title: '',
        }));
    const items = await pMap(
        list,
        (item) =>
            cache.tryGet(item.link!, async () => {
                const detailResponse = await got({
                    method: 'get',
                    url: item.link,
                });
                const content = load(detailResponse.data);
                item.title = content('h1', '.main-article').text();
                item.description = content('section.article-content').html();
                const info = content('span', '.props-of-title').not('#original-tag');
                item.author = info.eq(0).text();
                item.pubDate = parseDate(info.eq(1).text(), 'YYYY-MM-DD HH:mm', 8);
                return item;
            }),
        { concurrency: 3, stopOnError: false }
    );

    return {
        title: $('title').text(),
        link: targetUrl,
        description:
            '封面新闻作为华西都市报深度融合转型和打造新型主流媒体的载体，牢固确立移动优先战略，创新移动新闻产品，打造移动传播矩阵，封面新闻的传播力、引导力、影响力和公信力不断得到各方肯定。封面新闻突破千万的用户下载量，呈现出以四川为主阵地的全国分布态势，用户年龄构成以20-35岁为主，“亿万年轻人的生活方式”的定位初步得到体现。',
        language: 'zh-CN',
        item: items,
    };
}
