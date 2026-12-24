import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import MarkdownIt from '@/utils/markdown-it';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const md = MarkdownIt({ html: false, linkify: true });

async function handler(ctx: Context): Promise<Data> {
    const html = await ofetch<string>('https://www.kimi.com/en/blog/');
    const $ = load(html);
    const flight = $('script:contains("self.__next_f.push")')
        .toArray()
        .flatMap((el) =>
            Array.from(
                $(el)
                    .text()
                    .matchAll(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g),
                (match) => JSON.parse(match[1]) as string
            )
        )
        .join('');
    const row = flight.split('\n').find((line) => line.includes('"articleList":'))!;
    let articles: Array<{ title: string; image: string; href: string; date: string }> = [];
    JSON.parse(row.slice(row.indexOf(':') + 1), (key, value) => {
        if (key === 'articleList') {
            articles = value.items;
        }
        return value;
    });

    const items = await pMap(
        articles.slice(0, getRouteLimit(ctx, 20)),
        (article) => {
            const link = new URL(article.href, 'https://www.kimi.com').href;
            return cache.tryGet<DataItem>(`kimi:blog:${link}`, async () => {
                const page = await ofetch<string>(link);
                const $ = load(page);
                const { hostname } = new URL(link);
                const isKimi = hostname === 'www.kimi.com';
                if (isKimi) {
                    for (const template of $('template[id^="B:"]').toArray()) {
                        let node = template.nextSibling!;
                        while (!(node.type === 'comment' && node.data === '/$')) {
                            const next = node.nextSibling!;
                            $(node).remove();
                            node = next;
                        }
                        $(node).remove();
                        const $slot = $(`div[id="S:${template.attribs.id.slice(2)}"]`);
                        $(template).replaceWith($slot.contents());
                        $slot.remove();
                    }
                }
                const title = isKimi ? $('main h1').text() : article.title;

                const selectors = new Map([
                    ['www.kimi.com', 'main section.pb-20'],
                    ['github.com', 'article.markdown-body'],
                    ['huggingface.co', 'main .prose'],
                    ['moonshotai.github.io', 'body'],
                ]);
                const $content = $(selectors.get(hostname));
                $content
                    .find('h1, header, footer, button, script, #toc-popup, #toc-btn, .toc, [class*="animate-pulse"], .katex-html, a.anchor, img#banner, img[class*="hidden!"][class*="dark:block!"], svg[class*="quoteIcon"]')
                    .remove();
                $content
                    .find('svg')
                    .filter((_, el) => el.attribs.viewBox === '0 0 16 16')
                    .remove();
                $content.find('markdown').replaceWith((_, el) => {
                    const src = $(el).attr('src');
                    if (src) {
                        const url = new URL(src, link).href;
                        return $('<p>').append($('<a>').attr('href', url).text(url));
                    }
                    return md.render($(el).text().trim());
                });
                $content.find('latex-inline').replaceWith((_, el) => $('<code>').text($(el).text().trim()));
                $content.find('latex').replaceWith((_, el) => $('<pre>').append($('<code>').text($(el).text().trim())));
                $content.find('[node]').removeAttr('node');
                $content
                    .find('[style]')
                    .filter((_, el) => $(el).closest('svg').length === 0)
                    .removeAttr('style');
                $content.find('img').removeAttr('srcset sizes data-nimg');
                $content
                    .find('div')
                    .filter((_, el) => !$(el).text().trim() && $(el).find('img, video, audio, table, iframe, svg, math, pre, code').length === 0)
                    .remove();
                const body = $content.html()!.trim();

                return {
                    title,
                    link,
                    description: `${$('<figure>').append($('<img>').attr({ src: article.image, alt: '' }))}${body}`,
                    pubDate: parseDate(article.date, 8),
                    author: 'Kimi',
                    image: article.image,
                };
            });
        },
        { concurrency: 5 }
    );

    return {
        title: 'Kimi Research Blog',
        description: 'Our research seeks the optimal conversion from energy into intelligence.',
        link: 'https://www.kimi.com/en/blog/',
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/blog',
    name: 'Research Blog',
    url: 'kimi.com/en/blog',
    example: '/kimi/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Full-text research blog posts and open-source releases from Kimi (`kimi.com/en/blog`). Fetches up to 20 entries by default; supports the common `limit` query parameter.',
    zh: {
        name: '研究博客',
        description: '获取 Kimi（月之暗面）官方研究博客与开源模型发布全文（对应 `kimi.com/en/blog`），默认获取最多 20 篇，支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['www.kimi.com/blog', 'www.kimi.com/en/blog', 'www.kimi.com/blog/:slug', 'www.kimi.com/en/blog/:slug'],
            target: '/blog',
        },
        {
            source: ['kimi.com/blog', 'kimi.com/en/blog', 'kimi.com/blog/:slug', 'kimi.com/en/blog/:slug'],
            target: '/blog',
        },
        {
            source: ['www.kimi.ai/blog', 'www.kimi.ai/zh-hans/blog', 'www.kimi.ai/blog/:slug', 'www.kimi.ai/zh-hans/blog/:slug'],
            target: '/blog',
        },
        {
            source: ['kimi.ai/blog', 'kimi.ai/zh-hans/blog', 'kimi.ai/blog/:slug', 'kimi.ai/zh-hans/blog/:slug'],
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
