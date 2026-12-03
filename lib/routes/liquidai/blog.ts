import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Element } from 'domhandler';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { compareDates, parseDate } from '@/utils/time';

import { renderInteractiveLink } from './templates/description';

const rootUrl = 'https://www.liquid.ai';
const blogUrl = `${rootUrl}/news`;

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

function getPostLink(value: string) {
    const url = URL.parse(value);
    if (url?.origin === rootUrl && /^\/blog\/[^/]+$/.test(url.pathname)) {
        return `${rootUrl}${url.pathname}`;
    }
}

function replaceInteractiveCharts($: CheerioAPI, content: Cheerio<Element>, link: string) {
    const target = new URL(link);
    for (const element of content.find('h2[id], h3[id], h4[id], iframe[srcdoc]')) {
        const node = $(element);
        if (node.is('iframe')) {
            node.replaceWith(renderInteractiveLink(target.href, node.attr('title')));
        } else {
            target.hash = node.attr('id') ?? '';
        }
    }
}

function getPost(link: string) {
    return cache.tryGet(link, async () => {
        const response = await ofetch(link, { responseType: 'text', publicOnly: true });
        const $ = load(response);
        const article = $('article').first();
        const title = article.find('h1').first().text();
        const category = article.children('nav').find('a').last().text();
        const date = $('meta[property="article:published_time"]').attr('content') ?? article.find('time').first().attr('datetime');
        const content = $('article > div > div > .max-w-article').first();
        for (const heading of content.find('h1')) {
            if ($(heading).text() === title) {
                $(heading).remove();
            } else {
                heading.tagName = 'h2';
            }
        }
        content.find('img[src]').removeAttr('srcset sizes');
        replaceInteractiveCharts($, content, link);
        const description = content.html();
        if (!title || !description) {
            throw new Error(`Liquid AI blog post is missing its title or body: ${link}`);
        }

        return {
            title,
            link,
            description,
            pubDate: date ? parseDate(date) : undefined,
            author: 'Liquid AI',
            image: $('meta[property="og:image"]').attr('content'),
            category: category ? [category] : undefined,
        };
    });
}

async function handler(ctx: Context) {
    const sitemap = await ofetch(`${rootUrl}/sitemap.xml`, { responseType: 'text' });
    const $ = load(sitemap, { xml: true });
    const links = new Set<string>();
    for (const entry of $('urlset > url > loc')) {
        const link = getPostLink($(entry).text());
        if (link) {
            links.add(link);
        }
    }

    const items = await pMap([...links].slice(0, getRouteLimit(ctx, 20)), getPost, { concurrency: 4 });
    return {
        title: 'Liquid AI Blog',
        link: blogUrl,
        item: items.toSorted((a, b) => compareDates(b.pubDate, a.pubDate)),
    };
}
