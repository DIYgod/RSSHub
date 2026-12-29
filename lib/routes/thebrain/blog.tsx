import { load } from 'cheerio';
import type { Context } from 'hono';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import type { Data, DataItem, Language, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const baseUrl = 'https://www.thebrain.com';

const fetchDetails = async (link: string): Promise<Partial<DataItem>> => {
    const response = await ofetch(link);
    const $ = load(response);
    const article = $('main article');
    const header = article.children('header');
    const author = header.find('a[href^="/blog/authors/"]').last();
    const authorHref = author.attr('href');

    // The header carries the title and byline, plus an introduction on some posts.
    const intro = header.find('.cms-markdown').html() ?? '';
    article.find('header, footer, button, script').remove();
    const body = article.html();

    return {
        ...(body && { description: intro + body }),
        ...(authorHref && { author: [{ name: author.text(), url: new URL(authorHref, baseUrl).href }] }),
    };
};

const handler = async (ctx: Context): Promise<Data> => {
    const limit = getRouteLimit(ctx, 30);
    const targetUrl = `${baseUrl}/about/whats-new?type=blog`;

    const response = await ofetch(targetUrl);
    const $ = load(response);
    const language = ($('html').attr('lang') ?? 'en') as Language;

    const list = $('main a[href]:has(h3)')
        .toArray()
        .slice(0, limit)
        .map((el): DataItem => {
            const $el = $(el);
            const title = $el.find('h3').text();
            const imageSrc = $el.find('img').attr('src');
            const image = imageSrc ? new URL(imageSrc, baseUrl).href : undefined;
            const summary = $el.find('h3 + p').html();
            const date = $el.find('span.tabular-nums').text();

            return {
                title,
                link: new URL($el.attr('href')!, baseUrl).href,
                pubDate: date ? parseDate(`${date} +0000`, 'MMM D, YYYY ZZ') : undefined,
                description: renderToString(
                    <>
                        {image ? <img src={image} alt={title} /> : null}
                        {summary ? <p>{raw(summary)}</p> : null}
                    </>
                ),
                image,
            };
        });

    const items = await pMap(
        list,
        async (item) => {
            const details = await cache.tryGet(`thebrain:blog:v3:${item.link}`, () => fetchDetails(item.link!));
            return { ...item, ...details };
        },
        { concurrency: 3 }
    );

    return {
        title: 'TheBrain Blog',
        link: targetUrl,
        item: items,
        language,
    };
};

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'www.thebrain.com',
    maintainers: ['nczitzk'],
    handler,
    example: '/thebrain/blog',
    parameters: undefined,
    description: undefined,
    categories: ['new-media'],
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
            source: ['www.thebrain.com/blog', 'www.thebrain.com/about/whats-new'],
            target: '/blog',
        },
    ],
    view: ViewType.Articles,
};
