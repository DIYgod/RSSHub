import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const rootUrl = 'https://thelastboringslide.com';
const listUrl = `${rootUrl}/challenge`;

interface JsonLdNode {
    '@type'?: string;
    datePublished?: string;
    dateModified?: string;
    author?: { name?: string };
}

const absolutize = ($: CheerioAPI, base: string) => {
    $('a[href]').each((_, element) => {
        const anchor = $(element);
        anchor.attr('href', new URL(anchor.attr('href')!, base).href);
    });
    $('img[src]').each((_, element) => {
        const img = $(element);
        img.attr('src', new URL(img.attr('src')!, base).href);
    });
};

export const route: Route = {
    path: '/challenge',
    name: 'Challenge Showcase',
    url: 'thelastboringslide.com/challenge',
    example: '/thelastboringslide/challenge',
    description:
        'Entries from The Last Boring Slide Challenge leaderboard, in curated rank order. Each item includes the cover image, the full showcase write-up (highlights, technical breakdown and prompt) and links to the playable demo, the original site, the source code and the X thread.',
    categories: ['design'],
    maintainers: ['Rjnishant530'],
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
            source: ['thelastboringslide.com/challenge', 'thelastboringslide.com/showcase/:slug'],
            target: '/challenge',
        },
    ],
    view: ViewType.Articles,
    handler,
};

async function handler(ctx: Context): Promise<Data> {
    const html = await ofetch(listUrl);
    const $list = load(html);
    absolutize($list, listUrl);

    const items = await pMap(
        $list('#gallery-grid article.card h2 a').toArray().slice(0, getRouteLimit(ctx, 20)),
        (anchor) => {
            const link = anchor.attribs.href;
            return cache.tryGet(link, async () => {
                const detail = await ofetch(link);
                const $ = load(detail);
                absolutize($, link);
                const graph: JsonLdNode[] = JSON.parse($('script[type="application/ld+json"]').text())['@graph'];
                const app = graph.find((node) => node['@type'] === 'WebApplication');

                const body = $('.detail-grid > div');
                body.find('button').remove();
                body.find('.prompt-head').each((_, element) => {
                    const head = $(element);
                    const label = $('<strong>').text(head.text().trim());
                    head.replaceWith($('<p>').append(label));
                });

                const cover = $('.stage-cover img');
                const image = cover.attr('src');

                return {
                    title: $('.detail-head h1').text(),
                    link,
                    description: renderDescription({
                        image,
                        imageAlt: cover.attr('alt'),
                        tagline: $('.detail-head .tagline').text(),
                        body: body.html()!,
                        links: $('.stage-bar a.stage-btn')
                            .toArray()
                            .map((element) => ({ text: $(element).text().replace('↗', '').trim(), href: element.attribs.href })),
                    }),
                    pubDate: app?.datePublished ? parseDate(app.datePublished) : undefined,
                    updated: app?.dateModified ? parseDate(app.dateModified) : undefined,
                    author: app?.author?.name,
                    category: $('.detail-meta .badge-cat, .detail-meta .badge-model')
                        .toArray()
                        .map((element) => $(element).text()),
                    image,
                };
            });
        },
        { concurrency: 5 }
    );

    return {
        title: 'The Last Boring Slide Challenge',
        description: $list('meta[name="description"]').attr('content'),
        link: listUrl,
        image: `${rootUrl}/apple-touch-icon.png`,
        language: 'en',
        item: items,
    };
}
