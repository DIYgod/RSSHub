import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Element } from 'domhandler';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

import { renderReviewScore } from './templates/description';

const site = 'https://www.videogameschronicle.com';

export const route: Route = {
    path: '/latest',
    name: 'Latest articles',
    example: '/videogameschronicle/latest',
    url: 'www.videogameschronicle.com',
    categories: ['game'],
    description: 'Full articles from the official feed, including news, guides, reviews, and features.',
    zh: {
        name: '最新文章',
        description: '补全官方订阅中的游戏新闻、攻略、评测和专题正文。',
    },
    maintainers: ['ljh12138164'],
    radar: [{ source: ['www.videogameschronicle.com/', 'www.videogameschronicle.com/feed/'], target: '/latest' }],
    handler,
};

function getArticleLink(value: string | undefined) {
    const url = URL.parse(value ?? '');
    if (url?.origin === site && /^\/(?:news|guide|review|features)\/(?:[^/]+\/)*[^/]+\/?$/.test(url.pathname)) {
        return site + url.pathname.replace(/\/?$/, '/');
    }
}

function restoreImage($: CheerioAPI, element: Element) {
    const image = $(element);
    const candidates = image.attr('data-srcset');
    if (!candidates) {
        return;
    }
    const medium = /(?:^|,\s*)(\S+)\s+768w(?:,|$)/.exec(candidates)?.[1];
    const first = candidates.split(/\s+/, 1)[0];
    image.attr('src', medium ?? first);
    image.removeAttr('data-srcset data-sizes');
}

function fetchArticle(link: string) {
    return cache.tryGet(`vgc:article:${link}`, async () => {
        const response = await ofetch(link, { responseType: 'text', publicOnly: true });
        const $ = load(response, { scriptingEnabled: false });
        const main = $('article .post__content-main').first();
        const body = main.children('.post__content-body');
        if (!body.text().trim()) {
            throw new Error(`VGC article has no body: ${link}`);
        }

        main.find('.adcontainer, .signoff, script, style').remove();
        main.find('img[data-srcset]').each((_, element) => restoreImage($, element));

        const review = main.children('.review-details');
        const score = /\bscore-([0-5])\b/.exec(review.find('.review-details__score').first().attr('class') ?? '')?.[1];
        if (score) {
            review.find('.review-details__score').replaceWith(renderReviewScore(score));
        }
        const description = [main.children('.post__content-header').html(), body.html(), review.html()].filter(Boolean).join('');
        return {
            description,
            image: $('meta[property="og:image"]').attr('content'),
        };
    });
}

async function handler(ctx: Context) {
    const xml = await ofetch(`${site}/feed/`, { responseType: 'text' });
    const feed = await parser.parseString(xml);
    const posts = new Map<string, (typeof feed.items)[number] & { title: string }>();
    for (const post of feed.items) {
        const link = getArticleLink(post.link);
        if (link && post.title && !posts.has(link)) {
            posts.set(link, { ...post, title: post.title });
        }
    }

    const item = await pMap(
        [...posts].slice(0, getRouteLimit(ctx, 10)),
        async ([link, post]) => ({
            ...(await fetchArticle(link)),
            title: post.title,
            link,
            author: post.creator,
            pubDate: post.pubDate ? parseDate(post.pubDate) : undefined,
            category: post.categories,
        }),
        { concurrency: 4 }
    );

    return { title: 'VGC (Video Games Chronicle)', link: site, language: 'en' as const, item };
}
