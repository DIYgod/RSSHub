import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

import { renderVideo } from './templates/description';

const site = 'https://allenai.org';
async function handler(ctx: Context) {
    const xml = await ofetch(`${site}/rss.xml`);
    const feed = await parser.parseString(xml);

    const item = await pMap(
        feed.items.slice(0, getRouteLimit(ctx, 20)),
        (post) =>
            cache.tryGet(post.link!, async () => {
                const html = await ofetch(post.link!);
                const $ = load(html, { scriptingEnabled: false });
                const sections = $('main#main-content > section');
                const body = sections.slice(1).filter((_, element) => !$(element).find('form').length && $(element).find('h2, h3').first().text() !== 'Join us');

                body.find('noscript, button[aria-label="View image"]').each((_, element) => {
                    $(element).replaceWith($(element).contents());
                });
                body.find('style, img[aria-hidden="true"]').remove();
                body.find('picture img').removeAttr('style');

                const stream = $('script:contains("self.__next_f.push")')
                    .toArray()
                    .flatMap((element) =>
                        Array.from(
                            $(element)
                                .text()
                                .matchAll(/self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g),
                            (match) => JSON.parse(match[1]) as string
                        )
                    )
                    .join('');
                const ids = new Map(Array.from(stream.matchAll(/"muxPlaybackId":"([\w-]+)","blurUpThumb":"([^"]+)"/g), ([, id, placeholder]) => [placeholder, id]));
                body.find('mux-player').each((_, element) => {
                    const id = ids.get($(element).attr('placeholder')!);
                    $(element).replaceWith(renderVideo(`https://player.mux.com/${id}`));
                });

                if (!body.text().trim()) {
                    throw new Error(`Ai2 post has no article content: ${post.link}`);
                }

                return {
                    title: post.title!,
                    link: post.link,
                    pubDate: parseDate(post.pubDate!),
                    author: sections.first().find('p[class*="fw_[700]"]').text(),
                    description: body
                        .toArray()
                        .map((element) => $(element).html())
                        .join(''),
                    image: $('meta[property="og:image"]').attr('content'),
                };
            }),
        { concurrency: 5 }
    );

    return { title: 'Ai2 Blog', link: `${site}/research`, language: 'en', item } satisfies Data;
}

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'allenai.org/research',
    example: '/allenai/blog',
    categories: ['programming'],
    maintainers: ['ljh12138164'],
    radar: [
        {
            source: ['allenai.org/research', 'allenai.org/blog', 'allenai.org/rss.xml'],
            target: '/blog',
        },
    ],
    handler,
};
