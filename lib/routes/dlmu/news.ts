import { load } from 'cheerio';
import type { Context } from 'hono';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

export const route: Route = {
    path: '/news/:type',
    categories: ['university'],
    example: '/dlmu/news/zyxw',
    parameters: { type: '默认为 `zyxw`' },
    name: '新闻网',
    maintainers: ['arjenzhou'],
    handler,
    description: `| 主页新闻 | 综合新闻 | 媒体海大 | 一线风采 | 人才培养 | 学术科研 | 合作交流 | 海大人物 | 海大校报 | 理论园地 |
| :------: | :------: | :------: | :------: | :------: | :------: | :------: | :------: | :------: | :------: |
|   zyxw   |   zhxw   |   mthd   |   yxfc   |   rcpy   |   xsky   |   hzjl   |   hdrw   |   hdxb   |   llyd   |`,
};

const baseUrl = 'https://news.dlmu.edu.cn';

const types = new Set(['zyxw', 'zhxw', 'mthd', 'yxfc', 'rcpy', 'xsky', 'hzjl', 'hdrw', 'hdxb', 'llyd']);

async function handler(ctx: Context) {
    const { type } = ctx.req.param();
    const link = `${baseUrl}/wzsy/${types.has(type) ? type : 'zyxw'}.htm`;
    const response = await ofetch(link);

    const $ = load(response);
    const list = $('.twlb li, .tit-lt li')
        .toArray()
        .map((element): DataItem => {
            const a = $('a', element);
            return {
                link: new URL(a.attr('href')!, link).href,
                title: a.attr('title')!.trim(),
                description: $('.tw-tx p', element).text(),
                pubDate: parseDate(`${$('span', element).text()}-${$('b', element).text()}`, 8),
            };
        });

    return {
        link,
        title: `大连海事大学新闻 - ${$('.ny-tit').text().trim()}`,
        item: await Promise.all(
            list.map((item) =>
                cache.tryGet(item.link!, async () => {
                    if (!isOnSite(item.link, 'news.dlmu.edu.cn')) {
                        return item;
                    }
                    const response = await ofetch(item.link!);
                    const content = load(response);
                    item.description = content('.v_news_content').html() ?? item.description;
                    return item;
                })
            )
        ),
    };
}
