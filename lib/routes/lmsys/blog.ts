import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/blog',
    categories: ['programming'],
    example: '/lmsys/blog',
    radar: [
        {
            source: ['lmsys.org/blog', 'www.lmsys.org/blog'],
            target: '/blog',
        },
    ],
    name: 'Blog',
    description: 'Full articles on open-source AI infrastructure, model serving, and inference optimization.',
    zh: {
        name: '博客',
        description: '开源 AI 基础设施、模型服务和推理优化博客全文。',
    },
    maintainers: ['ljh12138164'],
    handler,
    url: 'lmsys.org/blog',
};

async function handler(ctx: Context) {
    const sitemap = await ofetch('https://www.lmsys.org/sitemap.xml');
    const $ = load(sitemap, { xml: true });
    const posts = $('urlset > url:has(loc:contains("/blog/"))')
        .toArray()
        .toSorted((a, b) => $(b).children('lastmod').text().localeCompare($(a).children('lastmod').text()))
        .slice(0, getRouteLimit(ctx, 20));

    const item = await pMap(
        posts,
        (entry) => {
            const link = `${$(entry).children('loc').text()}/`;
            return cache.tryGet(link, async () => {
                const response = await ofetch.raw(link);
                const $post = load(response._data);
                const article = $post('article');
                article.find('[data-blog-toc]').remove();
                return {
                    title: $post('h1').text(),
                    description: article.children('.post-prose').html() ?? article.html(),
                    link: response.url,
                    guid: link,
                    author: $post('.post-author, [class$="__byline"] > strong').text(),
                    image: $post('meta[property="og:image"]').attr('content'),
                    enclosure_type: $post('meta[property="og:image:type"]').attr('content'),
                    pubDate: parseDate($(entry).children('lastmod').text()),
                };
            });
        },
        { concurrency: 4 }
    );

    return {
        title: 'LMSYS Org Blog',
        link: 'https://www.lmsys.org/blog/',
        item,
    };
}
