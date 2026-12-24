import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import { parseDate } from '@/utils/time';

import got from './utils';

export const route: Route = {
    path: '/yjs/:path{.+}?',
    categories: ['university'],
    example: '/nuist/yjs/index/xwdt',
    parameters: { path: '默认为新闻动态' },
    description: `路径字段处填写的是对应南京信息工程大学研究生院学科建设处分类页网址中介于 **<https://yjs.nuist.edu.cn/>** 和 **.htm** 中间的一段。

如 [南京信息工程大学研究生院新闻动态](https://yjs.nuist.edu.cn/index/xwdt.htm) 的网址为 <https://yjs.nuist.edu.cn/index/xwdt.htm>，其中介于 **<https://yjs.nuist.edu.cn/>** 和 **.htm** 中间的一段为 \`index/xwdt\`。可以得到路由为 [\`/nuist/yjs/index/xwdt\`](https://rsshub.app/nuist/yjs/index/xwdt)

以下为部分分类：

| 新闻动态   | 培养通知 | 学位通知 | 教管通知  | 就业通知 |
| ---------- | -------- | -------- | --------- | -------- |
| index/xwdt | py1/pytz | xw1/xwtz | jygl/jgtz | jy1/jytz |`,
    name: '研究生院学科建设处',
    maintainers: ['gylidian', 'nczitzk'],
    handler,
};

async function handler(ctx) {
    const path = ctx.req.param('path') ?? 'index/xwdt';

    const rootUrl = 'https://yjs.nuist.edu.cn';
    const currentUrl = `${rootUrl}/${path}.htm`;

    const response = await got({
        method: 'get',
        url: currentUrl,
    });

    const $ = load(response.data);

    let items = $('ul.list li')
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);

            const a = $item.find('a');

            return {
                title: a.attr('title')!,
                link: new URL(a.attr('href')!, currentUrl).href,
                pubDate: parseDate(`${$item.find('.year').text()}-${$item.find('.day').text()}`, 8),
            };
        });

    items = await Promise.all(
        items.map((item) =>
            cache.tryGet(item.link!, async () => {
                const detailResponse = await got({
                    method: 'get',
                    url: item.link,
                });

                const content = load(detailResponse.data);

                item.description = content('.v_news_content').html();

                return item;
            })
        )
    );

    return {
        title: $('title').text(),
        link: currentUrl,
        item: items,
    };
}
