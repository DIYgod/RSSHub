import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const host = 'https://techcrunch.com';

const sections = {
    'top-headlines': {
        title: 'Top Headlines',
        selector: '.top-hero-package',
    },
    'most-popular': {
        title: 'Most Popular',
        selector: '.wp-block-techcrunch-most-popular-posts',
    },
    'in-brief': {
        title: 'In Brief',
        selector: '.in-brief-section',
    },
    video: {
        title: 'Video',
        selector: '.loop-card--post-type-tc_video',
    },
};

type WpPost = {
    date_gmt: string;
    link: string;
    title: { rendered: string };
    content: { rendered: string };
    yoast_head_json: {
        author?: string;
        og_image?: Array<{ url: string }>;
        schema?: { '@graph': Array<{ '@type': string; articleSection?: string[]; keywords?: string[] }> };
    };
};

type JwMedia = {
    playlist: Array<{
        image?: string;
        sources: Array<{ type?: string; height?: number; file: string }>;
    }>;
};

export const route: Route = {
    path: '/home/:section?',
    name: 'Homepage Sections',
    url: 'techcrunch.com/',
    example: '/techcrunch/home/most-popular',
    parameters: {
        section: {
            description: 'Homepage section',
            default: 'top-headlines',
            options: [
                { value: 'top-headlines', label: 'Top Headlines' },
                { value: 'most-popular', label: 'Most Popular' },
                { value: 'in-brief', label: 'In Brief' },
                { value: 'video', label: 'Video' },
            ],
        },
    },
    categories: ['new-media'],
    maintainers: ['Rjnishant530'],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['techcrunch.com/'],
            target: '/home/top-headlines',
        },
    ],
    description:
        'Full-text feeds for the curated sections of the TechCrunch homepage. `top-headlines` is the lead story package at the top of the page, including the Top Headlines list. For the latest posts use `/techcrunch/news`, and for topic sections such as AI or Startups use `/techcrunch/category/:categoryId`.',
    handler,
};

async function handler(ctx) {
    const sectionKey = ctx.req.param('section') ?? 'top-headlines';
    const section = sections[sectionKey];
    if (!section) {
        throw new Error(`Unknown section "${sectionKey}". Valid sections: ${Object.keys(sections).join(', ')}`);
    }

    const html = await ofetch(`${host}/`);
    const $ = load(html);

    const cards = $(section.selector)
        .find('.loop-card__title-link')
        .toArray()
        .slice(0, getRouteLimit(ctx, 20))
        .map((el) => {
            const loopCard = $(el).closest('.loop-card');
            return {
                link: el.attribs.href,
                type: loopCard.attr('class')?.match(/loop-card--post-type-([\w-]+)/)?.[1] ?? 'post',
                authors: loopCard
                    .find('.loop-card__author')
                    .toArray()
                    .map((author) => $(author).text())
                    .join(', '),
            };
        });

    // Fetch full posts in one REST request per post type, looked up by slug
    const responses = await Promise.all(
        Object.entries(Object.groupBy(cards, (card) => card.type)).map(([type, group]) =>
            ofetch<WpPost[]>(`${host}/wp-json/wp/v2/${type === 'post' ? 'posts' : type}`, {
                query: { slug: group!.map((card) => new URL(card.link).pathname.split('/').at(-2)).join(','), per_page: group!.length },
            })
        )
    );
    const postsByLink = new Map(responses.flat().map((post) => [post.link, post]));

    const items = await pMap(
        cards,
        async (card): Promise<DataItem> => {
            const post = postsByLink.get(card.link)!;
            const head = post.yoast_head_json;
            const article = head.schema?.['@graph'].find((node) => node['@type'] === 'NewsArticle');
            const $post = load(post.content.rendered, null, false);

            let video: { src: string; poster?: string } | undefined;
            const videoBox = $post('.jwppp-video-box');
            if (videoBox.length) {
                const mediaId = videoBox.find('meta[itemprop="contentUrl"]').attr('content')?.split('/').pop();
                video = mediaId
                    ? await cache.tryGet(`techcrunch:jwplayer:${mediaId}`, async () => {
                          const media = await ofetch<JwMedia>(`https://cdn.jwplayer.com/v2/media/${mediaId}`);
                          const playlistItem = media.playlist[0];
                          const source = playlistItem?.sources.filter((s) => s.type === 'video/mp4').toSorted((a, b) => b.height! - a.height!)[0];
                          return source ? { src: source.file, poster: playlistItem.image } : undefined;
                      })
                    : undefined;
                videoBox.remove();
            }
            $post('.jw-player-inline-promo').remove();
            $post('p')
                .filter((_, el) => !$post(el).text().trim())
                .remove();

            return {
                title: post.title.rendered,
                description: renderDescription({
                    head,
                    rendered: $post.html(),
                    video,
                }),
                link: post.link,
                pubDate: parseDate(`${post.date_gmt}Z`),
                author: head.author ?? card.authors,
                category: [...new Set<string>([...(article?.articleSection ?? []), ...(article?.keywords ?? [])])].map((category) => $post('<span>').html(category).text()),
                image: head.og_image?.[0]?.url.split('?', 1)[0],
                ...(video && {
                    enclosure_url: video.src,
                    enclosure_type: 'video/mp4',
                }),
            };
        },
        { concurrency: 5 }
    );

    return {
        title: `TechCrunch - ${section.title}`,
        link: host,
        description: 'Reporting on the business of technology, startups, venture capital funding, and Silicon Valley.',
        item: items,
    };
}
