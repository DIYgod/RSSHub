import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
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

// Homepage card post types and their WordPress REST bases
const restBases = new Map([
    ['post', 'posts'],
    ['tc_video', 'tc_video'],
    ['tc_podcast', 'tc_podcast'],
]);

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

const getVideo = (mediaId: string) =>
    cache.tryGet(`techcrunch:jwplayer:${mediaId}`, async () => {
        const media = await ofetch<JwMedia>(`https://cdn.jwplayer.com/v2/media/${mediaId}`);
        const playlistItem = media.playlist[0];
        const source = playlistItem?.sources.filter((s) => s.type === 'video/mp4').toSorted((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
        return source ? { src: source.file, poster: playlistItem.image } : undefined;
    });

type Card = {
    type: string;
    authors: string[];
};

const renderItem = async (post: WpPost, card: Card): Promise<DataItem> => {
    const head = post.yoast_head_json;
    const article = head.schema?.['@graph'].find((node) => node['@type'] === 'NewsArticle');
    const $ = load(post.content.rendered, null, false);

    let video: { src: string; poster?: string } | undefined;
    const videoBox = $('.jwppp-video-box');
    if (videoBox.length) {
        const mediaId = videoBox.find('meta[itemprop="contentUrl"]').attr('content')?.split('/').pop();
        video = mediaId ? await getVideo(mediaId) : undefined;
        videoBox.remove();
    }
    $('.wp-block-techcrunch-inline-cta, .jw-player-inline-promo, script, style').remove();
    $('p').each((_, el) => {
        const p = $(el);
        if (!p.text().trim() && !p.find('img, video, iframe').length) {
            p.remove();
        }
    });

    return {
        title: post.title.rendered,
        description: renderDescription({
            head,
            rendered: $.html(),
            video,
        }),
        link: post.link,
        pubDate: parseDate(`${post.date_gmt}Z`),
        author: head.author ?? (card.authors.length ? card.authors.join(', ') : undefined),
        category: [...new Set<string>([...(article?.articleSection ?? []), ...(article?.keywords ?? [])])].map((category) => $('<span>').html(category).text()),
        image: head.og_image?.[0]?.url.split('?', 1)[0],
        ...(video && {
            enclosure_url: video.src,
            enclosure_type: 'video/mp4',
        }),
    };
};

async function handler(ctx) {
    const sectionKey = ctx.req.param('section') ?? 'top-headlines';
    const section = sections[sectionKey];
    if (!section) {
        throw new Error(`Unknown section "${sectionKey}". Valid sections: ${Object.keys(sections).join(', ')}`);
    }

    const html = await ofetch(`${host}/`);
    const $ = load(html);

    const cards = new Map<string, Card>();
    $(section.selector)
        .find('.loop-card__title-link')
        .each((_, el) => {
            const link = $(el).attr('href');
            const loopCard = $(el).closest('.loop-card');
            const type = loopCard.attr('class')?.match(/loop-card--post-type-([\w-]+)/)?.[1] ?? 'post';
            if (link && restBases.has(type) && !cards.has(link)) {
                cards.set(link, {
                    type,
                    authors: loopCard
                        .find('.loop-card__author')
                        .toArray()
                        .map((author) => $(author).text().trim()),
                });
            }
        });
    const links = cards.keys().toArray().slice(0, getRouteLimit(ctx, 20));

    // Fetch full posts in one REST request per post type, looked up by slug
    const slugsByType = new Map<string, string[]>();
    for (const link of links) {
        const { type } = cards.get(link)!;
        const slug = new URL(link).pathname.split('/').findLast(Boolean)!;
        slugsByType.set(type, [...(slugsByType.get(type) ?? []), slug]);
    }
    const posts = (
        await Promise.all(
            [...slugsByType].map(([type, slugs]) =>
                ofetch<WpPost[]>(`${host}/wp-json/wp/v2/${restBases.get(type)}`, {
                    query: { slug: slugs.join(','), per_page: slugs.length },
                })
            )
        )
    ).flat();
    const postsByLink = new Map(posts.map((post) => [post.link, post]));

    const items = await pMap(
        links,
        (link) => {
            const post = postsByLink.get(link);
            if (!post) {
                logger.warn(`techcrunch: ${link} was not found in the REST API`);
                return null;
            }
            return renderItem(post, cards.get(link)!);
        },
        { concurrency: 5 }
    );

    return {
        title: `TechCrunch - ${section.title}`,
        link: host,
        description: 'Reporting on the business of technology, startups, venture capital funding, and Silicon Valley.',
        item: items.filter((item) => item !== null),
    };
}
