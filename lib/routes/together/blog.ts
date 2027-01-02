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

import { renderAudioSample, renderDescription, renderVideo } from './templates/description';

const handler = async (ctx: Context): Promise<Data> => {
    const rssXml = await ofetch('https://www.together.ai/blog/rss.xml', { responseType: 'text' });
    const $rss = load(rssXml, { xml: true });

    const items = await pMap(
        $rss('rss > channel > item').toArray().slice(0, getRouteLimit(ctx, 20)),
        (el) => {
            const $item = $rss(el);
            const link = $item.find('link').text();
            return cache.tryGet(link, async () => {
                const html = await ofetch(link);
                const $ = load(html);
                const $body = $('article.blog-detail_main');

                $body.find('[data-howler-src]').each((_, player) => {
                    const audioUrl = $(player).attr('data-howler-src');
                    $(player).replaceWith(renderAudioSample(audioUrl, $(player).find('.howler-player__title').text().replaceAll(/\s+/g, ' ').trim()));
                });
                $body.find('video').each((_, video) => {
                    const $source = $(video).find('source[src]');
                    const videoUrl = $(video).attr('src') || $source.attr('src');
                    const $embed = $(video).parent('.w-embed');
                    ($embed.children().length === 1 ? $embed : $(video)).replaceWith(renderVideo(videoUrl, $source.attr('type') || 'video/mp4', $(video).attr('poster')));
                });
                $body.find('iframe').each((_, frame) => {
                    const videoId = new URL($(frame).attr('src')!).pathname.split('/', 3)[2];
                    const $embed = $(frame).parent('.w-embed, .w-video');
                    ($embed.children().length === 1 ? $embed : $(frame)).replaceWith(renderYoutube(true, videoId));
                });
                $body.find('*').each((_, child) => {
                    for (const name of Object.keys(child.attribs)) {
                        if (name === 'style' || name === 'tabindex' || name.startsWith('data-wf-')) {
                            $(child).removeAttr(name);
                        }
                    }
                });

                const bodyHtml = $body.html()!;
                const image = $item.find(String.raw`media\:content`).attr('url') ?? $('meta[property="og:image"]').attr('content')!;
                const posting = JSON.parse($('script[type="application/ld+json"]:contains("BlogPosting")').text())['@graph'].find((node: { '@type': string }) => node['@type'] === 'BlogPosting');
                const authorName: string | undefined = posting?.author?.name;

                return {
                    title: $item.find('title').text() || $('h1').text(),
                    link,
                    pubDate: parseDate($item.find('pubDate').text()),
                    author: authorName
                        ? authorName
                              .replace(/^\s*by\s+/i, '')
                              .split(/(?:,| and )(?![^()]*\))/)
                              .map((name) => name.trim())
                              .filter(Boolean)
                              .map((name) => ({ name }))
                        : undefined,
                    category: $('.blog-detail_wrap .tag')
                        .toArray()
                        .map((tag) => $(tag).text()),
                    description: $body.find('figure.blog-detail_main-img img').length > 0 || bodyHtml.includes(image) ? bodyHtml : renderDescription(bodyHtml, image),
                    image,
                };
            });
        },
        { concurrency: 5 }
    );

    return {
        title: 'Together AI Blog',
        link: 'https://www.together.ai/blog',
        description: 'Latest news, research, model releases, and inference engineering posts from Together AI.',
        language: 'en',
        item: items,
    };
};

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'together.ai/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    example: '/together/blog',
    parameters: {},
    maintainers: ['ljh12138164'],
    description:
        'Full-text news, research, model launches, and engineering posts from the official Together AI blog (`together.ai/blog`) via its RSS feed, preserving hero media, `<audio>` samples, `<video>` players, YouTube/Vimeo embeds, code blocks, and tables. Returns up to 20 articles by default and supports the common `limit` parameter.',
    zh: {
        name: '博客',
        description: '通过官方 RSS 抓取 Together AI 官方博客全文（涵盖新闻动态、前沿研究、模型发布与推理工程实践），完整保留题图、音视频播放器、YouTube/Vimeo 视频嵌入、代码块与表格。默认返回最新 20 篇，支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['www.together.ai/blog', 'www.together.ai/blog/:slug', 'www.together.ai/blog/rss.xml', 'together.ai/blog', 'together.ai/blog/:slug'],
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
