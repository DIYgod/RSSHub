import { load } from 'cheerio';
import { escapeAttribute } from 'entities';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const baseUrl = 'https://www.mplus.org.hk';

export const route: Route = {
    path: '/content/:section?',
    example: '/mplus/content/magazine',
    name: '雜誌、展覽與今日呈獻',
    categories: ['travel'],
    maintainers: ['DIYgod'],
    parameters: { section: 'magazine（雜誌，預設）、exhibitions（展覽）或 today（今日呈獻）。' },
    radar: [
        { source: ['www.mplus.org.hk/tc/magazine'], target: '/content/magazine' },
        { source: ['www.mplus.org.hk/tc/exhibitions'], target: '/content/exhibitions' },
        { source: ['www.mplus.org.hk/tc/today'], target: '/content/today' },
    ],
    handler,
};

async function getItem(item: DataItem) {
    const details = await cache.tryGet(`mplus:details:${item.link}`, async () => {
        const response = await ofetch(item.link!);
        const $ = load(response);
        const content = $('.PagesMagazineArticle-body, .PagesExhibitionsDetail-story');
        content.find('button, svg, img[src^="data:"]').remove();
        const image = $('meta[property="og:image"]').attr('content');
        return {
            // articles made as an interactive page have no text in the HTML
            description: `${image ? `<img src="${escapeAttribute(image)}">` : ''}${content.html() || item.description || ''}`,
            category: $('.PagesMagazineArticleHeroInfo-footerTags a')
                .toArray()
                .map((tag) => $(tag).text()),
        };
    });
    return { ...item, ...details };
}

async function handler(ctx) {
    const section = ctx.req.param('section') ?? 'magazine';
    if (!['magazine', 'exhibitions', 'today'].includes(section)) {
        throw new InvalidParameterError('Choose magazine, exhibitions or today.');
    }
    const link = `${baseUrl}/tc/${section}/`;
    const response = await ofetch(link);
    const $ = load(response);
    const selectors = section === 'magazine' ? '.CommonMagazineItem-link[href]' : 'a.CommonExhibitionsItem[href], .PagesTodayHeroCarousel a[href]';
    const items = $(selectors)
        .toArray()
        .map((element): DataItem => {
            const card = $(element);
            const [date, author] = card.find('.CommonTitleColors-titleText, .CommonMagazineItem-body-author').first().text().split(' / ', 2);
            return {
                title: card.find('h3, .PagesTodayHeroCarousel-itemTitle').text(),
                link: new URL(card.attr('href')!, baseUrl).href,
                description: card.find('.CommonMagazineItem-body p').text(),
                pubDate: /\d{4}年/.test(date) ? parseDate(date, 'YYYY年M月D日') : undefined,
                author,
            };
        })
        // the carousel repeats its slides
        .filter((item, index, items) => items.findIndex((candidate) => candidate.link === item.link) === index)
        .slice(0, getRouteLimit(ctx, 20));
    return { title: $('title').text(), link, language: 'zh-TW' as const, item: await pMap(items, getItem, { concurrency: 3 }) };
}
