import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import { renderYoutube } from '@/routes/youtube/utils';
import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderEmbed, renderInteractiveNotice, renderVideo } from './templates/description';

const unwrapImage = (src: string) => new URL(src, 'https://sierra.ai').searchParams.get('src') ?? src;

const handler = async (ctx: Context): Promise<Data> => {
    const rssXml = await ofetch('https://sierra.ai/rss.xml');
    const $rss = load(rssXml, { xml: true });

    const items = await pMap(
        $rss('item').toArray().slice(0, getRouteLimit(ctx, 20)),
        (el) => {
            const $item = $rss(el);
            const link = $item.find('link').text();
            return cache.tryGet(link, async () => {
                const html = await ofetch(link);
                const $ = load(html);
                const ld = JSON.parse($('script[type="application/ld+json"]:contains("Article")').text());
                const og = $('meta[property="og:image"]').attr('content');

                const flight = $('script:contains("self.__next_f.push")')
                    .toArray()
                    .map((script) => JSON.parse($(script).text().slice('self.__next_f.push('.length, -1))[1])
                    .join('');
                const videos = flight
                    .matchAll(/"responsiveVideo":\{[^{}]*"desktop":\{[^}]*"_ref":"file-(\w+-\w+)"[^}]*\}\}(?:,"mobile":\{[^}]*"_ref":"file-(\w+-\w+)")?/g)
                    .toArray()
                    .map(([, desktop, mobile]) => ({
                        desktop: `https://cdn.sanity.io/files/ca4jck6w/production/${desktop.replace('-', '.')}`,
                        mobile: mobile && `https://cdn.sanity.io/files/ca4jck6w/production/${mobile.replace('-', '.')}`,
                    }));

                const $content = $('article').first().children().eq(1).children().eq(0).children().eq(1);

                $content.find('button:has(img)').each((_, button) => {
                    $(button).replaceWith($(button).contents());
                });
                $content.find('button').remove();

                $content
                    .find('figure')
                    .filter((_, figure) => $(figure).find('video').length > 0 || ($(figure).find('img, iframe, table').length === 0 && !$(figure).text().trim()))
                    .each((idx, figure) => {
                        const video = videos[idx];
                        if (!video) {
                            return;
                        }
                        const caption = $(figure).find('figcaption').first().html()?.trim();
                        $(figure).html(renderVideo(video, caption));
                    });

                $content.find('img[src^="/api/wistia-poster"]').each((_, img) => {
                    const id = new URL(img.attribs.src, 'https://sierra.ai').searchParams.get('id');
                    $(img)
                        .parent()
                        .replaceWith($('<iframe>').attr({ src: `https://fast.wistia.net/embed/iframe/${id}?web_component=true&seo=true`, title: 'Wistia video player' }));
                });

                $content.find('iframe').each((_, iframe) => {
                    const { src, title } = iframe.attribs;
                    if (!src) {
                        $(iframe).replaceWith(renderInteractiveNotice(link, title));
                    } else if (src.startsWith('https://www.youtube.com/embed/')) {
                        $(iframe).replaceWith(renderYoutube(true, new URL(src).pathname.split('/', 3)[2]));
                    } else {
                        $(iframe).replaceWith(renderEmbed(src, title));
                    }
                });

                $content.find('img').each((_, img) => {
                    $(img).attr('src', unwrapImage(img.attribs.src)).removeAttr('srcset sizes');
                });

                $content.find('svg').remove();
                $content.find('*').each((_, child) => {
                    for (const name of Object.keys(child.attribs)) {
                        if (name === 'class' || name === 'style' || name.startsWith('data-')) {
                            $(child).removeAttr(name);
                        }
                    }
                });

                return {
                    title: $item.find('title').text(),
                    link,
                    pubDate: parseDate($item.find('pubDate').text()),
                    author: ld?.author?.map(({ name, url }: { name: string; url?: string }) => ({ name, url })),
                    description: $content.html() ?? undefined,
                    image: og ? unwrapImage(og) : $content.find('img').attr('src'),
                };
            });
        },
        { concurrency: 5 }
    );

    return {
        title: 'Sierra Blog',
        link: 'https://sierra.ai/blog',
        description: 'News, product updates, engineering deep dives, and customer stories from Sierra.',
        language: 'en',
        item: items,
    };
};

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'sierra.ai/blog',
    categories: ['programming'],
    example: '/sierra/blog',
    parameters: {},
    maintainers: ['ljh12138164'],
    description: 'Full-text news, product updates, engineering deep dives, and customer stories from the official Sierra blog via its RSS feed.',
    zh: {
        name: '博客',
        description: '通过官方 RSS 获取 Sierra 博客的产品更新、工程实践与客户案例全文。',
    },
    radar: [
        {
            source: ['sierra.ai/blog', 'sierra.ai/blog/:slug', 'sierra.ai/rss.xml'],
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
    view: ViewType.Articles,
    handler,
};
