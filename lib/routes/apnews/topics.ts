import { load } from 'cheerio';
import { routePath } from 'hono/route';
import pMap from 'p-map';

import type { DataItem, Language, Route } from '@/types';
import { ViewType } from '@/types';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { fetchArticle, fetchPage, removeDuplicateByKey } from './utils';

const HOME_PAGE = 'https://apnews.com';

export const route: Route = {
    path: ['/topics/:topic?', '/nav/:nav{.+}?'],
    categories: ['traditional-media'],
    example: '/apnews/topics/apf-topnews',
    view: ViewType.Articles,
    parameters: {
        topic: {
            description: 'Topic name, can be found in URL. For example: the topic name of AP Top News [https://apnews.com/apf-topnews](https://apnews.com/apf-topnews) is `apf-topnews`',
            default: 'trending-news',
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
            source: ['apnews.com/hub/:topic'],
            target: '/topics/:topic',
        },
    ],
    name: 'Topics',
    maintainers: ['zoenglinghou', 'mjysci', 'TonyRL'],
    handler,
};

async function handler(ctx) {
    const { topic = 'trending-news', nav = '' } = ctx.req.param();
    const useNav = routePath(ctx) === '/apnews/nav/:nav{.+}?';
    const url = useNav ? `${HOME_PAGE}/${nav}` : `${HOME_PAGE}/hub/${topic}`;
    const response = await fetchPage(url);
    const $ = load(response);

    const list = $(':is(.PagePromo-content, .PageListStandardE-leadPromo-info) bsp-custom-headline')
        .toArray()
        .slice(0, getRouteLimit(ctx))
        .map((e) => ({
            title: $(e).find('span.PagePromoContentIcons-text').text(),
            link: $(e).find('a').attr('href'),
            pubDate: parseDate(Number($(e).closest('.PagePromo').attr('data-posted-date-timestamp'))),
        }))
        .filter((e) => e.link !== undefined);

    const items = ctx.req.query('fulltext') === 'true' ? await pMap(list, (item) => fetchArticle(item), { concurrency: 10 }) : list;

    return {
        title: $('title').text(),
        description: $("meta[property='og:description']").attr('content'),
        link: url,
        item: removeDuplicateByKey(items, 'link') as DataItem[],
        language: $('html').attr('lang') as Language,
    };
}
