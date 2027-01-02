import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const categories = {
    focus: {
        tc: '要聞',
        sc: '要闻',
    },
    instant: {
        tc: '快訊',
        sc: '快讯',
    },
    local: {
        tc: '港聞',
        sc: '港闻',
        query: { region_id: 1 },
    },
    greaterchina: {
        tc: '兩岸',
        sc: '两岸',
        query: { region_id: 2 },
    },
    world: {
        tc: '國際',
        sc: '国际',
        query: { region_id: 3 },
    },
    finance: {
        tc: '財經',
        sc: '财经',
        query: { region_id: 4 },
    },
    sports: {
        tc: '體育',
        sc: '体育',
        query: { region_id: 5 },
    },
    weather: {
        tc: '天氣',
        sc: '天气',
        query: { tag_ids: '250477,108' },
    },
};

const languages = {
    tc: 'zh_hk',
    sc: 'zh_cn',
};

const rootUrl = 'https://news.tvb.com';
const apiUrl = `${rootUrl}/app/public/homepage`;
// The API has a fixed page size.
const pageSize = 12;

export const route: Route = {
    path: '/news/:category?/:language?',
    categories: ['traditional-media'],
    example: '/tvb/news',
    parameters: { category: '分类，见下表，默认为要聞', language: '语言，见下表' },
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
            source: ['news.tvb.com/'],
            target: '/news',
        },
    ],
    name: '新闻',
    maintainers: ['nczitzk'],
    handler,
    description: `分类

| 要聞  | 快訊    | 港聞  | 兩岸         | 國際  | 財經    | 體育   | 天氣    |
| ----- | ------- | ----- | ------------ | ----- | ------- | ------ | ------- |
| focus | instant | local | greaterchina | world | finance | sports | weather |

语言

| 繁 | 简 |
| -- | -- |
| tc | sc |`,
};

async function handler(ctx) {
    const { category = 'focus', language = 'tc' } = ctx.req.param();
    if (!Object.hasOwn(categories, category)) {
        throw new InvalidParameterError(`Invalid category: ${category}. Supported categories: ${Object.keys(categories).join(', ')}.`);
    }
    if (!Object.hasOwn(languages, language)) {
        throw new InvalidParameterError(`Invalid language: ${language}. Supported languages: ${Object.keys(languages).join(', ')}.`);
    }
    const limit = getRouteLimit(ctx, 24);
    const lang = languages[language];

    const pages = await pMap(
        Array.from({ length: Math.ceil(limit / pageSize) }, (_, index) => index + 1),
        (page) => ofetch<{ data: { content: Array<{ type: string; data: any }> } }>(apiUrl, { query: { ...categories[category].query, lang, page } }),
        { concurrency: 3 }
    );
    const list = pages.flatMap((page) => page.data.content.filter((item) => item.type === 'article').map((item) => item.data)).slice(0, limit);

    const items = await pMap(
        list,
        (item) => {
            const link = `${rootUrl}/${language}/${item.id}`;
            return cache.tryGet(link, async (): Promise<DataItem> => {
                const { data } = await ofetch(`${apiUrl}/content/article/${item.id}`, { query: { lang } });
                return {
                    title: data.title,
                    link,
                    pubDate: parseDate(data.publish_at, 8),
                    category: [data.category, ...data.tags.map((tag) => tag.name)],
                    description: renderToString(
                        <>
                            {data.cover.map((image) => (
                                <img src={image.url} />
                            ))}
                            {raw(data.content)}
                        </>
                    ),
                };
            });
        },
        { concurrency: 3 }
    );

    return {
        title: `TVB News - ${categories[category][language]}`,
        link: `${rootUrl}/${language}`,
        item: items,
    };
}
