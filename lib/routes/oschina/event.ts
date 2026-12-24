import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { apiBaseUrl } from './utils';

interface EventResponse {
    result: {
        id: number;
        topic: string;
        description: string;
        createTime: string;
        updateTime: string;
        imgUrl: string;
        province: string;
        city: string;
        userVo: { name: string; spaceUrl: string; portraitUrl: string };
    };
}

const handler = async (ctx: Context): Promise<Data> => {
    const { category = 'latest' } = ctx.req.param();
    const limit = getRouteLimit(ctx, 30);
    const baseUrl = 'https://www.oschina.net';
    const targetUrl = new URL(`event?tab=${category}`, baseUrl).href;
    const response = await ofetch<{ result: Array<{ id: number }> }>(`${apiBaseUrl}/oschinapi/event/index/${category}`, {
        query: {
            pageNum: 1,
            pageSize: limit,
        },
    });
    const items: DataItem[] = await pMap(
        response.result,
        async ({ id: eventId }) => {
            const details = await cache.tryGet(`oschina:event:details:${eventId}`, async () => {
                const response = await ofetch<EventResponse>(`${apiBaseUrl}/oschinapi/event/id`, { query: { id: eventId } });
                const event = response.result;

                return {
                    title: event.topic,
                    description: event.description,
                    pubDate: parseDate(event.createTime, 8),
                    updated: parseDate(event.updateTime, 8),
                    image: event.imgUrl,
                    category: [event.province + event.city].filter(Boolean),
                    author: [{ name: event.userVo.name, url: event.userVo.spaceUrl, avatar: event.userVo.portraitUrl }],
                };
            });
            return { ...details, link: `${baseUrl}/event/${eventId}` };
        },
        { concurrency: 3 }
    );

    return {
        title: `OSCHINA - ${category === 'recommend' ? '强力推荐' : '最新活动'}`,
        link: targetUrl,
        item: items,
        language: 'zh-CN',
        id: targetUrl,
    };
};

export const route: Route = {
    path: '/event/:category?',
    name: '活动',
    url: 'www.oschina.net',
    maintainers: ['nczitzk'],
    handler,
    example: '/oschina/event',
    parameters: {
        category: '分类，默认为 `latest`，即最新活动，可在对应分类页 URL 中找到',
    },
    description: `::: tip
若订阅 [强力推荐](https://www.oschina.net/event?tab=recommend)，网址为 \`https://www.oschina.net/event?tab=recommend\`，请截取 \`https://www.oschina.net/event?tab=\` 到末尾的部分 \`recommend\` 作为 \`category\` 参数填入，此时目标路由为 [\`/oschina/event/recommend\`](https://rsshub.app/oschina/event/recommend)。
:::

| 强力推荐  | 最新活动 |
| --------- | -------- |
| recommend | latest   |`,
    categories: ['programming'],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportRadar: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            title: '强力推荐',
            source: ['www.oschina.net/event'],
            target: '/event/recommend',
        },
        {
            title: '最新活动',
            source: ['www.oschina.net/event'],
            target: '/event/latest',
        },
    ],
    view: ViewType.Articles,
};
