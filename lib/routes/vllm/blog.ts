import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

async function handler(ctx: Context): Promise<Data> {
    const rssXml = await ofetch<string>('https://vllm.ai/blog/rss.xml');
    const feed = await parser.parseString(rssXml);

    const items = await pMap(
        feed.items.slice(0, getRouteLimit(ctx, 20)),
        (item) =>
            cache.tryGet(`vllm:blog:${item.link}`, async () => {
                const link = item.link!;
                const html = await ofetch<string>(link);
                const $ = load(html);
                const $body = $('article')
                    .first()
                    .children('div')
                    .not(String.raw`.lg\:hidden`);

                $body.find('button, style, details.kimi-contents').remove();
                $body
                    .find('[style]')
                    .filter((_, el) => $(el).closest('svg').length === 0)
                    .removeAttr('style');
                $body.find('div').each((_, el) => {
                    if (!$(el).text().trim() && $('img, video, audio, table, iframe, svg, math, mjx-container, pre, code, hr', el).length === 0) {
                        $(el).remove();
                    }
                });

                const ogImage = $('meta[property="og:image"]').attr('content')!;
                const images = $body
                    .find('img')
                    .toArray()
                    .map((el) => new URL($(el).attr('src')!, link).href);
                const image = new URL(ogImage).pathname === '/og' ? (images.find((src) => /\.(?:png|webp|jpe?g|gif)$/i.test(new URL(src).pathname)) ?? images[0]) : ogImage;

                return {
                    title: item.title!,
                    link,
                    description: $body.html()?.trim(),
                    pubDate: parseDate(item.isoDate!),
                    author: item.creator,
                    category: item.categories,
                    image,
                };
            }),
        { concurrency: 5 }
    );

    return {
        title: 'vLLM Blog',
        description: 'Technical articles, release announcements, model guides, and community updates from the vLLM project.',
        link: 'https://vllm.ai/blog',
        language: 'en-us',
        item: items,
    };
}

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'vllm.ai/blog',
    example: '/vllm/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Full-text articles, release announcements, and model guides from the official vLLM blog. Fetches up to 20 entries by default via the official RSS feed; supports the common `limit` query parameter.',
    zh: {
        name: '博客',
        description: '通过官方 RSS 发现并抓取 vLLM 官方博客全文（涵盖技术文章、版本发布与模型指南），默认获取最多 20 篇，支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['vllm.ai/blog', 'vllm.ai/blog/:slug', 'vllm.ai/blog/rss.xml', 'vllm.ai/blog/atom.xml'],
            target: '/blog',
        },
        {
            source: ['blog.vllm.ai/', 'blog.vllm.ai/:slug'],
            target: '/blog',
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
        supportRadar: true,
    },
    handler,
};
