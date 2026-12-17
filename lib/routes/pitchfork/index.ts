import { load } from 'cheerio';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/',
    categories: ['new-media'],
    example: '/pitchfork',
    parameters: {},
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
            source: ['pitchfork.com'],
            target: '/',
        },
    ],
    name: 'Latest',
    maintainers: ['ashi-koki'],
    handler,
    url: 'pitchfork.com',
    description: 'The latest Pitchfork articles, including news, album reviews, features, and lists, with the full article text and images.',
};

const pickSrcset = (srcset?: string) => {
    if (!srcset) {
        return;
    }
    return srcset
        .split(',')
        .map((part) => part.trim().split(/\s+/))
        .toSorted((a, b) => Number((b[1] ?? '0').replace(/[a-z]+$/i, '')) - Number((a[1] ?? '0').replace(/[a-z]+$/i, '')))[0]?.[0];
};

const extractArticle = (html: string, link: string) => {
    const $ = load(html);
    const image = $('meta[property="og:image"]').attr('content');
    const $content = $('[data-testid="BodyWrapper"] .body__inner-container');

    $content
        .find(
            'script, style, noscript, iframe, svg, button, form, input, native-ad, [data-testid="ProductEmbedWrapper"], [data-testid="ReviewEmbedWrapper"], [data-testid="ContentCardEmbedWrapper"], [data-testid="IframeEmbed"], [data-testid="PaywallInlineBarrierWrapper"], [data-testid="ListenerScore"], [class*="consumer-marketing-unit"], [class*="AdWrapper"], .ad, .ad__slot'
        )
        .remove();

    $content.find('picture').each((_, el) => {
        const $img = $(el).find('img').first();
        if ($img.length) {
            $(el).replaceWith($img);
        } else {
            $(el).remove();
        }
    });

    $content.find('img').each((_, el) => {
        const $img = $(el);
        const src = $img.attr('src') ?? $img.attr('data-src') ?? pickSrcset($img.attr('srcset'));
        if (src) {
            $img.attr('src', new URL(src, link).href);
        } else {
            $img.remove();
        }
    });

    $content.find('a').each((_, el) => {
        const $a = $(el);
        const href = $a.attr('href');
        if (href && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
            $a.attr('href', new URL(href, link).href);
        }
    });

    $content.find('*').each((_, el) => {
        const attribs = Object.keys((el as any).attribs ?? {});
        for (const attr of attribs) {
            if (!['href', 'src', 'alt'].includes(attr)) {
                $(el).removeAttr(attr);
            }
        }
    });

    $content.find('div, span, p, figure').each((_, el) => {
        const $el = $(el);
        if ($el.children().length === 0 && !$el.text().trim()) {
            $el.remove();
        }
    });

    const body = $content
        .toArray()
        .map((el) => $(el).html() ?? '')
        .join('');

    return {
        image,
        description: (image ? `<img src="${image}">` : '') + body,
    };
};

async function handler(ctx) {
    const rootUrl = 'https://pitchfork.com';
    const limit = getRouteLimit(ctx, 10);

    const feedText = await ofetch(`${rootUrl}/feed/rss`);
    const feed = await parser.parseString(feedText);

    const items = await pMap(
        feed.items.slice(0, limit),
        (item) =>
            cache.tryGet(item.link!, async () => {
                const articleText = await ofetch(item.link!);
                const { image, description } = extractArticle(articleText, item.link!);

                return {
                    title: item.title!,
                    link: item.link,
                    pubDate: item.isoDate ? parseDate(item.isoDate) : undefined,
                    author: item.creator,
                    category: item.categories,
                    image,
                    description,
                };
            }),
        { concurrency: 3 }
    );

    return {
        title: feed.title!,
        link: rootUrl,
        description: feed.description,
        item: items,
    };
}
