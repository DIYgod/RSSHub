import { load } from 'cheerio';

import type { Route } from '@/types';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/news',
    categories: ['travel'],
    example: '/guangzhoumetro/news',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '新闻',
    maintainers: ['HankChow'],
    handler,
};

async function handler() {
    const newsUrl = 'https://www.gzmtr.com/gywm/xwzx/gsxw.htm';
    const response = await got(newsUrl);
    const data = response.data;

    const $ = load(data);
    const list = $('ul.ag_h_w li')
        .toArray()
        .map((item) => {
            const $item = $(item);
            const url = new URL($item.find('a').attr('href')!, newsUrl).href;
            const title = $item.find('a').text();
            const publishTime = parseDate($item.find('span').text().trim(), 8);
            return {
                title,
                link: url,
                author: '广州地铁',
                pubtime: publishTime,
            };
        });

    return {
        title: '广州地铁新闻',
        link: newsUrl,
        description: '广州地铁新闻',
        item: list.map((item) => ({
            title: item.title,
            pubDate: item.pubtime,
            link: item.link,
            author: item.author,
        })),
    };
}
