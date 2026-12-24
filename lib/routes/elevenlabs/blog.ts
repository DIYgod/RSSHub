import { load } from 'cheerio';
import pMap from 'p-map';

import { renderYoutube } from '@/routes/youtube/utils';
import type { Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderEmbed, renderQuestion, renderTable, renderVideo } from './templates/description';

const imageUrl = (src: string) => (src.startsWith('/_next/image') ? new URL(src, 'https://elevenlabs.io').searchParams.get('url')! : src);

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'elevenlabs.io/blog',
    example: '/elevenlabs/blog',
    categories: ['new-media'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Full-text product updates, research, and customer stories from the official blog.',
    zh: {
        name: '博客',
        description: '通过官方 RSS 获取 ElevenLabs 的产品动态、研究文章和客户案例全文。',
    },
    radar: [
        {
            source: ['elevenlabs.io/blog', 'elevenlabs.io/blog/:slug', 'elevenlabs.io/blog/rss.xml'],
            target: '/blog',
        },
    ],
    handler: async (ctx) => {
        const xml = await ofetch('https://elevenlabs.io/blog/rss.xml', { responseType: 'text' });
        const $ = load(xml, { xmlMode: true });
        const entries = $('rss > channel > item')
            .toArray()
            .map((element) => {
                const item = $(element);
                return {
                    title: item.children('title').text(),
                    link: item.children('link').text(),
                    pubDate: parseDate(item.children('pubDate').text()),
                    category: item
                        .children('category')
                        .toArray()
                        .map((category) => $(category).text()),
                    author:
                        item
                            .children(String.raw`dc\:creator`)
                            .toArray()
                            .map((author) => $(author).text())
                            .join(', ') || undefined,
                };
            });

        const item = await pMap(
            entries.slice(0, getRouteLimit(ctx, 20)),
            (entry) =>
                cache.tryGet(`elevenlabs:blog:${entry.link}`, async () => {
                    const html = await ofetch(entry.link);
                    const $ = load(html);
                    const body = $('article .rich-text-blog > .typography');

                    body.find('button[slot="trigger"][aria-controls]').replaceWith((_, button) => {
                        const id = $(button).attr('aria-controls');
                        body.find('[role="group"]')
                            .filter((_, panel) => $(panel).attr('id') === id)
                            .removeAttr('hidden aria-hidden style');
                        return renderQuestion($(button).text());
                    });

                    // The embedded player props are serialized in the Next.js Flight stream.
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
                    const sources = Array.from(stream.matchAll(/"src":("(?:\\.|[^"\\])*"),"withBorder":[^,\n]+,"withPlayButtonLabels":/g), (match) => JSON.parse(match[1]) as string);
                    const placeholders = body.find('figure [class~="tw-aspect-video"]');
                    placeholders.not(':has(video)').replaceWith((index) => {
                        const url = new URL(sources[index]);
                        return url.hostname === 'youtu.be' ? renderYoutube(true, url.pathname.slice(1)) : renderEmbed(`https://player.vimeo.com/video${url.pathname}`, url.href);
                    });
                    placeholders.has('video').replaceWith((_, placeholder) => {
                        const src = $(placeholder).find('source[type="video/mp4"]').attr('src') ?? '';
                        const poster = $(placeholder).find('img').attr('src');
                        return renderVideo(src, poster ? imageUrl(poster) : undefined);
                    });

                    body.find('img')
                        .attr('src', (_, src) => imageUrl(src))
                        .removeAttr('srcset sizes style');
                    body.find('button, svg[aria-hidden="true"]').remove();

                    body.find('div[role="table"]').replaceWith((_, table) =>
                        renderTable(
                            $(table)
                                .children('[role="row"], [role="rowgroup"]')
                                .toArray()
                                .map((row) =>
                                    $(row)
                                        .children('[role="cell"], [role="rowheader"], [role="columnheader"]')
                                        .toArray()
                                        .map((cell) => ({ html: $(cell).html() ?? '', header: $(cell).attr('role') !== 'cell' }))
                                )
                        )
                    );

                    const cover = $('meta[property="og:image"]').attr('content');
                    return { ...entry, description: body.html(), image: cover === 'https://elevenlabs.io/cover.png' ? body.find('img').attr('src') : cover };
                }),
            { concurrency: 5 }
        );

        return {
            title: 'ElevenLabs Blog',
            link: 'https://elevenlabs.io/blog',
            language: 'en',
            item,
        };
    },
};
