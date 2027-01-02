import { load } from 'cheerio';
import pMap from 'p-map';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

import { renderBenchmarkFigure, renderChartLabels } from './templates/description';

const svgColors = new Map([
    ['var(--ds-blue-700)', '#0070f3'],
    ['var(--ds-blue-900)', '#0068d6'],
    ['var(--ds-blue-100)', '#ebf5ff'],
    ['var(--ds-pink-700)', '#e93d82'],
    ['var(--ds-pink-900)', '#cb1d63'],
    ['var(--ds-pink-100)', '#fcebf3'],
    ['var(--ds-gray-alpha-400)', '#d4d4d4'],
    ['var(--ds-gray-alpha-700)', '#737373'],
    ['var(--ds-gray-300)', '#e6e6e6'],
    ['var(--ds-gray-400)', '#ebebeb'],
    ['var(--ds-gray-600)', '#737373'],
    ['var(--ds-gray-800)', '#7d7d7d'],
    ['var(--ds-gray-900)', '#4d4d4d'],
    ['var(--ds-gray-1000)', '#171717'],
    ['var(--ds-background-100)', '#ffffff'],
    ['var(--ds-background-200)', '#fafafa'],
    ['var(--color-next-blue)', '#0057ff'],
]);

const unwrapNextImage = (src: string) => new URL(new URL(src, 'https://nextjs.org').searchParams.get('url')!).href;

const handler: Route['handler'] = async (ctx) => {
    const rssXml = await ofetch('https://nextjs.org/feed.xml', { responseType: 'text' });
    const feed = await parser.parseString(rssXml);

    const item = await pMap(
        feed.items.slice(0, getRouteLimit(ctx, 20)),
        (entry) =>
            cache.tryGet(entry.link!, async () => {
                const html = await ofetch<string>(entry.link!);
                const $ = load(html);
                const $body = $('[class*="--article-full-width"]');

                $body.find('figure:has([role="progressbar"])').each((_, fig) => {
                    const $fig = $(fig);
                    const columns = new Set(
                        $fig
                            .find('[role="progressbar"]')
                            .toArray()
                            .map((bar) => $(bar).attr('aria-label')!.split(': ', 1)[0])
                    );
                    const rows = $fig
                        .find('[role="group"]')
                        .toArray()
                        .map((group) => ({
                            metric: $(group).prev().contents().first().text(),
                            values: $(group)
                                .find('[role="progressbar"]')
                                .toArray()
                                .map((bar) => $(bar).attr('aria-label')!.split(': ', 2)[1] ?? `${$(bar).attr('aria-valuenow')}%`),
                            change: $(group).prev().find('span').contents().last().text(),
                        }));
                    $fig.replaceWith(renderBenchmarkFigure($fig.children('figcaption').text(), [...columns], rows));
                });

                $body.find('svg').each((_, svg) => {
                    const $svg = $(svg);
                    const $overlay = $svg.next('div:has(span[style*="left:"])');
                    if ($overlay.length > 0) {
                        const [width, height] = $svg.attr('viewBox')!.split(' ').slice(2).map(Number);
                        const labels = $overlay
                            .find('span')
                            .toArray()
                            .map((span) => {
                                const match = /left:([\d.]+)%;top:([\d.]+)%;transform:translate\(([^,]+)/.exec($(span).attr('style')!);
                                return {
                                    x: Math.round((Number(match?.[1]) / 100) * width * 10) / 10,
                                    y: Math.round((Number(match?.[2]) / 100) * height * 10) / 10,
                                    anchor: match?.[3] === '-100%' ? 'end' : match?.[3] === '-50%' ? 'middle' : 'start',
                                    text: $(span).text(),
                                };
                            });
                        $svg.append(renderChartLabels(labels));
                        $overlay.remove();
                    }
                    $svg.find('[fill], [stroke], [stop-color]')
                        .addBack()
                        .each((__, el) => {
                            for (const attr of ['fill', 'stroke', 'stop-color']) {
                                const value = $(el).attr(attr);
                                if (value) {
                                    $(el).attr(
                                        attr,
                                        value.replaceAll(/var\(--[a-z0-9-]+\)/g, (token) => svgColors.get(token) ?? token)
                                    );
                                }
                            }
                        });
                });

                $body.find('button, .sr-only, a.next-site-heading-anchor-link, svg[data-slot="geist-icon"], [data-section="tabs"] svg').remove();
                $body.find(String.raw`.hidden.dark-theme\:block`).remove();
                $body.find('[style]:not(svg, svg *)').removeAttr('style');
                $body.find('[class]:not(svg, svg *, pre, code)').removeAttr('class');

                $body.find('img[src^="/_next/image"]').attr('src', (_, src) => unwrapNextImage(src));
                $body.find('img').removeAttr('srcset sizes data-nimg');
                $body.find('video[poster]').each((_, video) => {
                    const $video = $(video);
                    const width = Number($video.attr('width'));
                    const height = Number($video.attr('height'));
                    $video.attr({
                        poster: unwrapNextImage($video.attr('poster')!),
                        width: '800',
                        height: String(Math.round((800 * height) / width)),
                    });
                });

                $body.find('div').each((_, div) => {
                    if (!$(div).text() && $(div).find('img, video, audio, table, iframe, svg, math, mjx-container, pre, code, hr').length === 0) {
                        $(div).remove();
                    }
                });

                const ld: { author: Array<{ name: string }> } = JSON.parse($('script[type="application/ld+json"]').text());
                const teamName = $('header button[aria-label*="Team"]').attr('aria-label')?.split(':', 1)[0];

                return {
                    title: entry.title!,
                    link: entry.link!,
                    description: $body.html()!,
                    pubDate: parseDate(entry.pubDate!),
                    author: ld.author.length > 0 ? ld.author.map(({ name }) => ({ name })) : teamName ? [{ name: teamName }] : undefined,
                    image: $('meta[property="og:image"]').attr('content'),
                };
            }),
        { concurrency: 5 }
    );

    return {
        title: 'Next.js Blog',
        link: 'https://nextjs.org/blog',
        language: 'en-us',
        item,
    };
};

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'nextjs.org/blog',
    example: '/nextjs/blog',
    categories: ['program-update'],
    view: ViewType.Articles,
    maintainers: ['equt', 'ljh12138164'],
    description: 'Full-text articles, release notes, and security advisories from the official Next.js blog. Fetches up to 20 entries by default via the official RSS feed; supports the common `limit` query parameter.',
    zh: {
        name: '博客',
        description: '通过官方 RSS 抓取 Next.js 官方博客全文（涵盖版本发布、工程实践与安全通告），默认获取最多 20 篇，支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['nextjs.org/blog', 'nextjs.org/blog/:slug', 'nextjs.org/feed.xml'],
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
