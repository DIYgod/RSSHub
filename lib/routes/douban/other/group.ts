import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/group/:groupid/:type?',
    categories: ['social-media'],
    view: ViewType.SocialMedia,
    example: '/douban/group/648102',
    parameters: {
        groupid: '豆瓣小组的 id',
        type: {
            description: '类型',
            default: 'latest',
            options: [
                {
                    label: '最新',
                    value: 'latest',
                },
                {
                    label: '最热',
                    value: 'essence',
                },
                {
                    label: '精华',
                    value: 'elite',
                },
            ],
        },
    },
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
            source: ['www.douban.com/group/:groupid'],
            target: '/group/:groupid',
        },
    ],
    name: '小组',
    maintainers: ['DIYgod'],
    handler,
};

async function handler(ctx) {
    const groupid = ctx.req.param('groupid');
    const type = ctx.req.param('type');

    const url = `https://www.douban.com/group/${groupid}/${type && type !== 'latest' ? `?type=${type}` : ''}`;
    const response = await got({
        method: 'get',
        url,
    });

    const $ = load(response.data);
    const list = $('.olt tr:not(.th)').slice(0, 30).toArray();

    const items = await pMap(
        list,
        (item) => {
            const $1 = $(item);
            const result: DataItem = {
                title: $1.find('.title a').attr('title')!,
                author: $1.find('a').eq(1).text(),
                link: $1.find('.title a').attr('href'),
            };
            const topicId = result.link!.match(/\/group\/topic\/(\d+)/)![1];
            return cache.tryGet(`douban:group:topic:${topicId}`, async () => {
                // The topic page on www.douban.com redirects to a verification page, so read the topic from the mobile API
                const { data: topic } = await got(`https://m.douban.com/rexxar/api/v2/group/topic/${topicId}`, {
                    headers: { Referer: 'https://m.douban.com/' },
                });
                // Throw so that an empty body is never cached
                if (!topic.content) {
                    throw new Error(`The Douban API returned no content for group topic ${topicId}.`);
                }

                result.pubDate = parseDate(topic.create_time, 'YYYY-MM-DD HH:mm:ss', 8);
                // Topics with a horizontal layout keep their pictures out of the content
                const photos = topic.image_layout === 'horizontal' ? topic.photos.map((photo) => `<br><img src="${photo.image.normal.url}">`).join('') : '';
                result.description = topic.content + photos;
                return result;
            });
        },
        { concurrency: 3 }
    );

    return {
        title: `豆瓣小组-${$('h1').text().trim()}`,
        link: url,
        item: items,
    };
}
