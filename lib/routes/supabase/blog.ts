import type { Cheerio } from 'cheerio';
import { load } from 'cheerio';
import type { AnyNode } from 'domhandler';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderArticleDescription } from './templates/description';

interface JsonLdPerson {
    name?: string;
}

interface JsonLdBlogPosting {
    author?: JsonLdPerson | JsonLdPerson[];
}

const normalizeMatchText = (text: string): string => text.replaceAll(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

const normalizeMarkdown = (raw: string): string =>
    normalizeMatchText(
        raw
            .replaceAll(/!\[[^\]]*\]\([^)]*\)/g, ' ')
            .replaceAll(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replaceAll(/```[\w-]*(?=\r?\n)/g, ' ')
    );

const findAnchor = (blockTexts: string[], anchor: string, fromEnd: boolean, startIndex: number): number => {
    for (const length of [48, 32, 20, 12]) {
        const needle = fromEnd ? anchor.slice(-length) : anchor.slice(0, length);
        const index = needle.length < 8 ? -1 : blockTexts.findIndex((text, i) => i >= startIndex && text.includes(needle));
        if (index !== -1) {
            return index;
        }
    }
    return -1;
};

async function handler(ctx): Promise<Data> {
    const xml = await ofetch('https://supabase.com/rss.xml');
    const $feed = load(xml, { xmlMode: true });

    const limit = Math.min(getRouteLimit(ctx, 15), 100);

    const items = await pMap(
        $feed('item').toArray().slice(0, limit),
        (el) => {
            const $item = $feed(el);
            const link = $item.find('link').text();
            return cache.tryGet(link, async () => {
                const [html, markdown] = await Promise.all([ofetch(link), ofetch(`${link}.md`)]);
                const $ = load(html);
                const jsonLd: JsonLdBlogPosting = JSON.parse($('script[type="application/ld+json"]:contains("BlogPosting")').text());

                const content = $('article .prose');
                content.find('style, a[aria-label="Copy link to section"], span.sr-only, svg[aria-hidden="true"]').remove();
                content.find('.ch-code-line-number').remove();
                content.find('.ch-codeblock').each((_, block) => {
                    const codeText = $(block)
                        .find('.ch-code-scroll-parent')
                        .children('div')
                        .toArray()
                        .map((line) => $(line).text())
                        .join('\n');
                    $(block).replaceWith($('<pre>').append($('<code>').text(codeText)));
                });
                content.find('iframe').removeAttr('class');
                content.find('video').attr('controls', '').removeAttr('class');

                const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
                const blocks = content.children().toArray();
                const blockTexts = blocks.map((block) => normalizeMatchText($(block).text()));
                let cursor = 0;
                let prevEnd = 0;
                let lastInserted: Cheerio<AnyNode> | undefined;
                for (const match of body.matchAll(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
                    const end = match.index + match[0].length;
                    const image = $('<img>').attr('src', match[2]).attr('alt', match[1]);
                    const figure = $('<figure>').append(image);
                    const textBefore = normalizeMarkdown(body.slice(Math.max(0, match.index - 320), match.index));
                    const textAfter = normalizeMarkdown(body.slice(end, end + 320));
                    const afterBlockIdx = findAnchor(blockTexts, textBefore.slice(-64), true, cursor);
                    const beforeBlockIdx = findAnchor(blockTexts, textAfter.slice(0, 64), false, cursor);

                    if (lastInserted && !normalizeMarkdown(body.slice(prevEnd, match.index))) {
                        lastInserted.after(figure);
                    } else if (afterBlockIdx >= 0) {
                        $(blocks[afterBlockIdx]).after(figure);
                        cursor = afterBlockIdx;
                    } else if (beforeBlockIdx >= 0) {
                        $(blocks[beforeBlockIdx]).before(figure);
                        cursor = beforeBlockIdx;
                    } else {
                        content.append(figure);
                    }
                    lastInserted = figure;
                    prevEnd = end;
                }

                const heroImage = $('main div[class*="aspect-"] img');
                const heroSrc = new URL(heroImage.attr('src') ?? '', 'https://supabase.com').searchParams.get('url') ?? '';
                const heroImageUrl = new URL(heroSrc, 'https://supabase.com').href;
                return {
                    title: $item.find('title').text(),
                    link,
                    description: renderArticleDescription({ heroImageUrl, heroAlt: heroImage.attr('alt'), bodyHtml: content.html() ?? '' }),
                    pubDate: parseDate($item.find('pubDate').text()),
                    author: [jsonLd.author ?? []]
                        .flat()
                        .map((person) => person.name)
                        .join(', '),
                    category: $('main a[href^="/blog/categories/"], main a[href^="/blog/tags/"]')
                        .toArray()
                        .map((tag) => $(tag).text()),
                    image: heroImageUrl,
                };
            });
        },
        { concurrency: 3 }
    );

    return {
        title: 'Supabase Blog',
        description: 'The latest news, engineering deep dives, and product announcements from Supabase.',
        link: 'https://supabase.com/blog',
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'supabase.com/blog',
    example: '/supabase/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Latest full-text articles from the official Supabase Blog (`supabase.com/blog`), enriching the excerpt-only official RSS feed with complete article content, normalized code blocks, categories, authors, and media.',
    zh: {
        name: '博客',
        description: '获取 Supabase 官方博客（`supabase.com/blog`）最新全文文章，在官方摘要 RSS 基础上补全完整正文、格式化代码块、分类标签、作者与媒体内容。',
    },
    radar: [
        {
            source: ['supabase.com/blog', 'supabase.com/blog/*'],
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
    },
    handler,
};
