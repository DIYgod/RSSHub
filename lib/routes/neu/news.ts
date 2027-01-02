import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';
import { finishArticleItem, WeChatMpError } from '@/utils/wechat-mp';

const baseUrl = 'https://neunews.neu.edu.cn';

export const route: Route = {
    path: '/news/:type',
    categories: ['university'],
    example: '/neu/news/ddyw',
    parameters: { type: '种类名，见下表' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        { source: ['neunews.neu.edu.cn/'], target: '/news/ddyw' },
        ...['ddyw', 'mtdd', 'tzgg', 'rcpy', 'zhxw', 'yxdt', 'jsdd', 'tsdd', 'xykd', 'rmdd', 'wsd', 'Focus', 'Media', 'Research'].map((type) => ({
            source: [`neunews.neu.edu.cn/${type}.htm`],
            target: `/news/${type}`,
        })),
    ],
    name: '新闻网',
    maintainers: ['JeasonLau'],
    handler,
    description: `| 种类名   | 参数     |
| -------- | -------- |
| 东大要闻 | ddyw     |
| 媒体东大 | mtdd     |
| 通知公告 | tzgg     |
| 综合新闻 | zhxw     |
| 人才培养 | rcpy     |
| 一线动态 | yxdt     |
| 讲述东大 | jsdd     |
| 图说东大 | tsdd     |
| 校园看点 | xykd     |
| 融媒东大 | rmdd     |
| 微视点   | wsd      |
| Focus    | Focus    |
| Media    | Media    |
| Research | Research |`,
};

async function handler(ctx) {
    const type = ctx.req.param('type');
    const newsUrl = `${baseUrl}/${type}.htm`;
    const response = await got(newsUrl);

    const data = response.data;
    const $ = load(data);

    const items = $('.n_left li[id^="line_"]')
        .toArray()
        .map((item): DataItem & { link: string } => {
            const $item = $(item);
            return {
                title: $item.find('.txt').find('h2, h3, p').first().text().trim(),
                link: new URL($item.find('a').attr('href')!, baseUrl).href,
                pubDate: parseDate($item.find('time').text(), ['MM/DD/YYYY', 'YYYY-MM-DD'], 8),
            };
        });

    const results = await pMap(
        items,
        async (item) => {
            if (new URL(item.link).hostname === 'mp.weixin.qq.com') {
                try {
                    return await finishArticleItem({ ...item, guid: item.link });
                } catch (error) {
                    // keep the list entry when the article has been removed
                    if (error instanceof WeChatMpError) {
                        return item;
                    }
                    throw error;
                }
            }

            if (!isOnSite(item.link, 'neu.edu.cn')) {
                return item;
            }

            const details = await cache.tryGet(`${item.link}:article-body`, async () => {
                const result = await got(item.link);
                const $ = load(result.data);

                const info = $('.dtl_tit').text();
                const author = info.match(/来源[:：]\s*(\S+)/)?.[1];
                const date = info.match(/更新日期[:：]\s*(\d{4}-\d{2}-\d{2})/)?.[1];
                return {
                    title: $('.dtl_tit h1').text() || item.title,
                    author,
                    pubDate: date ? parseDate(date, 8) : item.pubDate,
                    description: $('.article_content').html(),
                };
            });
            return { ...item, ...details };
        },
        { concurrency: 3 }
    );

    return {
        title: `东北大学新闻网-${$('head title').text()}`,
        link: newsUrl,
        item: results,
    };
}
