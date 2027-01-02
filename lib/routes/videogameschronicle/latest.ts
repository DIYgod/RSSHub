import { load } from 'cheerio';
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

async function handler(ctx: Context) {
    const xml = await ofetch(`${site}/feed/`, { responseType: 'text' });
    const feed = await parser.parseString(xml);

    const item = await pMap(
        feed.items.filter((post) => /\.com\/(?:news|guide|review|features)\/./.test(post.link!)).slice(0, getRouteLimit(ctx, 10)),
        (post) =>
            cache.tryGet(post.link!, async () => {
                const response = await ofetch(post.link!);
                const $ = load(response, { scriptingEnabled: false });
                const main = $('article .post__content-main');

                main.find('.adcontainer, .signoff, style').remove();
                main.find('img[data-srcset]').each((_, element) => {
                    const image = $(element);
                    const candidates = image.attr('data-srcset')!;
                    const medium = /(?:^|,\s*)(\S+)\s+768w(?:,|$)/.exec(candidates)?.[1];
                    image.attr('src', medium ?? candidates.split(/\s+/, 1)[0]);
                    image.removeAttr('data-srcset data-sizes');
                });

                const review = main.children('.review-details');
                const score = /\bscore-([0-5])\b/.exec(review.find('.review-details__score').attr('class') ?? '')?.[1];
                if (score) {
                    review.find('.review-details__score').replaceWith(renderReviewScore(score));
                }
                return {
                    title: post.title!,
                    link: post.link,
                    description: [main.children('.post__content-body').html(), review.html()].filter(Boolean).join(''),
                    author: post.creator,
                    pubDate: parseDate(post.pubDate!),
                    category: post.categories,
                    image: $('meta[property="og:image"]').attr('content'),
                };
            }),
        { concurrency: 4 }
    );

    return { title: 'VGC (Video Games Chronicle)', link: site, language: 'en' as const, item };
}
