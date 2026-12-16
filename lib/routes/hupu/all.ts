import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import got from '@/utils/got';

import { extractForumThreadDates, getEntryDetails } from './utils';

export const route: Route = {
    path: '/all/:id?',
    categories: ['bbs'],
    example: '/hupu/all/topic-daily',
    parameters: { id: '编号，可在对应热帖版面 URL 中找到，默认为步行街每日话题' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['bbs.hupu.com/topic-daily'],
            target: '/all/topic-daily',
        },
    ],
    name: '热帖',
    maintainers: ['nczitzk'],
    handler,
    description: `::: tip
更多热帖版面参见 [论坛](https://bbs.hupu.com)
:::`,
};

async function handler(ctx) {
    const id = ctx.req.param('id') ?? 'topic-daily';

    const rootUrl = 'https://bbs.hupu.com';
    const currentUrl = `${rootUrl}/${id}`;

    const response = await got({
        method: 'get',
        url: currentUrl,
    });

    const $ = load(response.data);
    const threadDates = extractForumThreadDates($);

    let items = $('div.t-info > a, a.p-title')
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);

            return {
                title: $item.text(),
                link: `https://m.hupu.com/bbs${$item.attr('href')}`,
                pubDate: threadDates.get($item.attr('href')!),
            };
        });

    items = await Promise.all(items.map((item) => getEntryDetails(item)));

    return {
        title: `虎扑社区 - ${$('.middle-title, .bbs-sl-web-intro-detail-title').text()}`,
        link: currentUrl,
        item: items,
    };
}
