import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { compareDates, parseDate } from '@/utils/time';

import { renderInteractiveLink } from './templates/description';

export const route: Route = {
    path: '/blog',
    categories: ['programming'],
    example: '/liquidai/blog',
    radar: [
        {
            source: ['www.liquid.ai/blog', 'www.liquid.ai/news', 'www.liquid.ai/engineering'],
            target: '/blog',
        },
    ],
    name: 'Blog',
    description: 'Full articles on model launches, engineering, and research.',
    zh: {
        name: '博客',
        description: '模型发布、工程实践与研究博客全文。',
    },
    maintainers: ['ljh12138164'],
    handler,
    url: 'www.liquid.ai/news',
};

async function handler(ctx: Context) {
    const sitemap = await ofetch('https://www.liquid.ai/sitemap.xml');
    const $sitemap = load(sitemap, { xml: true });
    const links = $sitemap('urlset > url > loc:contains("liquid.ai/blog/")')
        .toArray()
        .slice(0, getRouteLimit(ctx, 20))
        .map((entry) => $sitemap(entry).text());

    const items = await pMap(
        links,
        (link) =>
            cache.tryGet(link, async () => {
                const response = await ofetch(link);
                const $ = load(response);
                const article = $('article');
                const content = $('article > div > div > .max-w-article');
                for (const heading of content.find('h1')) {
                    heading.tagName = 'h2';
                }
                content.find('img[src]').removeAttr('srcset sizes');
                const target = new URL(link);
                for (const element of content.find('h2[id], iframe[srcdoc]')) {
                    const node = $(element);
                    if (node.is('iframe')) {
                        node.replaceWith(renderInteractiveLink(target.href, node.attr('title')));
                    } else {
                        target.hash = node.attr('id') ?? '';
                    }
                }

                return {
                    title: article.find('h1').text(),
                    link,
                    description: content.html(),
                    pubDate: parseDate($('meta[property="article:published_time"]').attr('content')!),
                    author: 'Liquid AI',
                    image: $('meta[property="og:image"]').attr('content'),
                    category: [article.children('nav').find('a').last().text()],
                };
            }),
        { concurrency: 4 }
    );
    return {
        title: 'Liquid AI Blog',
        link: 'https://www.liquid.ai/news',
        item: items.toSorted((a, b) => compareDates(b.pubDate, a.pubDate)),
    };
}
