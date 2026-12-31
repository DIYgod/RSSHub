import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

const rootUrl = 'https://latepost.com';

// The ids come from the previous version of the site, which redirects them to these pages.
const columns: Record<string, { title: string; path: string }> = {
    '1': { title: '晚点独家', path: 'zh/type/exclusive/' },
    '2': { title: '人物访谈', path: 'zh/type/interview/' },
    '4': { title: '普通报道', path: 'zh/type/article/' },
};
const latest = { title: '最新报道', path: 'zh/news/' };

export const route: Route = {
    path: '/:proma?',
    categories: ['new-media'],
    example: '/latepost',
    parameters: { proma: '栏目 id，见下表，默认为最新报道' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '报道',
    maintainers: ['nczitzk'],
    handler,
    description: `| 最新报道 | 晚点独家 | 人物访谈 | 普通报道 |
| -------- | -------- | -------- | -------- |
|          | 1        | 2        | 4        |`,
};

async function handler(ctx): Promise<Data> {
    const proma = ctx.req.param('proma');
    const limit = getRouteLimit(ctx, 5);

    if (proma && !Object.hasOwn(columns, proma)) {
        throw new InvalidParameterError(`LatePost has no column ${proma}. Choose ${Object.keys(columns).join(', ')}, or leave it out for the latest reports.`);
    }
    const column = proma ? columns[proma] : latest;
    const currentUrl = new URL(column.path, rootUrl).href;

    const response = await ofetch(currentUrl);
    const $ = load(response);

    const list = $('.feed-list article.card')
        .slice(0, limit)
        .toArray()
        .map((element): DataItem & { link: string } => {
            const card = $(element);
            const a = card.find('h2 a');
            const link = new URL(a.attr('href')!, rootUrl).href;
            return {
                title: a.text(),
                link,
                guid: `latepost-${link.match(/\/(\d+)\/?$/)?.[1] ?? link}`,
                pubDate: parseDate(card.find('time').attr('datetime')!),
            };
        });

    const items = await pMap(
        list,
        (item) =>
            cache.tryGet(item.link, async () => {
                // only follow links on the site itself
                if (!isOnSite(item.link, 'latepost.com')) {
                    return item;
                }
                const detailResponse = await ofetch(item.link);
                const content = load(detailResponse);

                const cover = content('img.article-cover').attr('src');
                const coverHtml = cover ? `<img src="${cover}">` : '';
                const deck = content('.article-deck').html();
                const deckHtml = deck ? `<blockquote>${deck}</blockquote>` : '';

                const writers = content('.byline-group')
                    .filter((_, element) => content(element).find('.byline-label').text().trim() === '文')
                    .first();
                writers.find('.byline-label, .byline-sep').remove();

                return {
                    ...item,
                    description: coverHtml + deckHtml + (content('.prose').html() ?? ''),
                    author: writers.text().trim().replaceAll(/\s+/g, ' '),
                    category: content('.article-rubric .tag')
                        .toArray()
                        .map((element) => content(element).text().trim())
                        .filter(Boolean),
                };
            }),
        { concurrency: 3 }
    );

    const icon = new URL('favicon-192x192.png', rootUrl).href;

    return {
        title: `晚点 - ${column.title}`,
        link: currentUrl,
        description: $('meta[name="description"]').attr('content'),
        language: 'zh-CN',
        image: icon,
        icon,
        logo: icon,
        author: '晚点',
        item: items,
    };
}
