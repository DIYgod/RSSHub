import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Element } from 'domhandler';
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
const research = `${site}/research`;

function getPostLink(value: string) {
    const url = URL.parse(value);
    if (url?.origin === site && /^\/blog\/[^/]+\/?$/.test(url.pathname)) {
        return site + url.pathname.replace(/\/$/, '');
    }
}

function getPlaybackIds($: CheerioAPI) {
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
    return new Map(Array.from(stream.matchAll(/"muxPlaybackId":"([\w-]+)","blurUpThumb":"([^"]+)"/g), ([, id, placeholder]) => [placeholder, id]));
}

function fetchPost(link: string, title: string) {
    return cache.tryGet(`allenai:blog:${link}`, async () => {
        const html = await ofetch(link, { responseType: 'text', publicOnly: true, redirect: 'error' });
        const $ = load(html, { scriptingEnabled: false });
        const sections = $('main#main-content > section');
        const body = sections.slice(1).filter((_, element) => !$(element).find('form').length && $(element).find('h2, h3').first().text() !== 'Join us');
        const author = sections.first().find('p[class*="fw_[700]"]').first().text();

        body.find('noscript, button[aria-label="View image"]').each((_, element) => {
            $(element).replaceWith($(element).contents());
        });
        body.find('script, style, img[aria-hidden="true"]').remove();
        body.find('picture img').removeAttr('style');
        body.find('h1')
            .filter((_, element) => $(element).text() === title)
            .remove();
        restoreVideos($, body.find('mux-player').toArray(), link);

        const description = body
            .toArray()
            .map((element) => $(element).html())
            .join('');
        if (!description || !body.text().trim()) {
            throw new Error(`Ai2 post has no article content: ${link}`);
        }

        return { author, description, image: $('meta[property="og:image"]').attr('content') };
    });
}

function restoreVideos($: CheerioAPI, players: Element[], link: string) {
    if (!players.length) {
        return;
    }
    const ids = getPlaybackIds($);
    for (const player of players) {
        const element = $(player);
        const id = ids.get(element.attr('placeholder') ?? '');
        if (!id) {
            throw new Error(`Ai2 post video is missing a Mux playback ID: ${link}`);
        }
        element.replaceWith(renderVideo(`https://player.mux.com/${id}`));
    }
}

async function handler(ctx: Context) {
    const feed = await parser.parseString(await ofetch(`${site}/rss.xml`, { responseType: 'text' }));
    const posts = new Map<string, { title: string; pubDate?: string }>();
    for (const { link, title, pubDate } of feed.items) {
        const url = getPostLink(link ?? '');
        if (url && title && !posts.has(url)) {
            posts.set(url, { title, pubDate });
        }
    }

    const item = await pMap(
        [...posts].slice(0, getRouteLimit(ctx, 20)),
        async ([link, { title, pubDate }]) => ({
            ...(await fetchPost(link, title)),
            title,
            link,
            pubDate: pubDate ? parseDate(pubDate) : undefined,
        }),
        { concurrency: 5 }
    );

    return { title: 'Ai2 Blog', link: research, language: 'en', item } satisfies Data;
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
