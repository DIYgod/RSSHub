import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const rootUrl = 'https://www.electronicsforu.com';
const apiUrl = `${rootUrl}/wp-json/wp/v2`;

interface WpTerm {
    id: number;
    name: string;
    slug: string;
    link: string;
    taxonomy: string;
}

interface WpCategory {
    id: number;
    name: string;
    link: string;
    description: string;
}

interface WpPost {
    id: number;
    date_gmt: string;
    modified_gmt: string;
    link: string;
    format: string;
    title: { rendered: string };
    content: { rendered: string };
    excerpt: { rendered: string };
    _embedded?: {
        author?: Array<{ name?: string }>;
        'wp:term'?: WpTerm[][];
        'wp:featuredmedia'?: Array<{ source_url?: string; alt_text?: string }>;
    };
}

const decodeHtml = (html: string) => load(html, null, false).text().trim();

const getCategory = (slug: string) =>
    cache.tryGet<WpCategory>(`electronicsforu:category:${slug}`, async () => {
        const categories = await ofetch<WpCategory[]>(`${apiUrl}/categories`, {
            query: { slug, _fields: 'id,name,link,description' },
        });
        if (!categories.length) {
            throw new InvalidParameterError(`Unknown category "${slug}". Use the last part of a category URL, e.g. "new-products" for https://www.electronicsforu.com/category/news/new-products.`);
        }
        return categories[0];
    });

const cleanBody = (html: string, link: string) => {
    const $ = load(html, null, false);

    // EFY++ premium posts embed a MemberPress paywall notice and login form in place of the rest of the article
    const isPremium = $('.mepr_error, .mp_wrapper').length > 0;
    $('.mp_wrapper').each((_, el) => {
        const parent = $(el).parent('div');
        if (parent.length && parent.children().length === 1 && !parent.parent().length) {
            parent.remove();
        } else {
            $(el).remove();
        }
    });
    $('.mepr_error, script, style, noscript, form').remove();
    $('p').each((_, el) => {
        const p = $(el);
        if (!p.text().trim() && !p.find('img, iframe, video').length) {
            p.remove();
        }
    });

    $('a[href]').each((_, el) => {
        const a = $(el);
        a.attr('href', new URL(a.attr('href')!, link).href);
    });
    $('img').each((_, el) => {
        const img = $(el);
        const src = img.attr('data-lazy-src') || img.attr('data-src') || img.attr('src');
        if (src) {
            img.attr('src', new URL(src, link).href);
        }
        img.removeAttr('data-lazy-src').removeAttr('data-src').removeAttr('loading').removeAttr('decoding');
    });

    return { body: $.html().trim(), isPremium };
};

// Video posts keep their player in a theme field that the REST API does not expose, so read it from the article page
const getVideoEmbed = async (link: string) => {
    try {
        return await cache.tryGet(`electronicsforu:video:${link}`, async () => {
            const html = await ofetch(link);
            const $ = load(html);
            return $('.tdb_single_featured_image .wpb_video_wrapper iframe').attr('src') ?? '';
        });
    } catch (error) {
        // Keep the item with its featured image when the article page is unavailable
        logger.warn(`electronicsforu: failed to fetch video embed from ${link}: ${error}`);
        return '';
    }
};

const toItem = async (post: WpPost): Promise<DataItem> => {
    const embedded = post._embedded ?? {};
    const featured = embedded['wp:featuredmedia']?.[0];
    const image = featured?.source_url;
    const author = embedded.author
        ?.map((a) => a.name)
        .filter(Boolean)
        .join(', ');
    const category = [
        ...new Set(
            embedded['wp:term']
                ?.flat()
                .filter((term) => term.taxonomy === 'category' || term.taxonomy === 'post_tag')
                .map((term) => decodeHtml(term.name))
        ),
    ];

    const { body, isPremium } = cleanBody(post.content.rendered || post.excerpt.rendered, post.link);
    // Prepend the featured image only when the body does not already show it
    const imageBase = image?.replace(/\.[a-z]+$/i, '').replace(/-scaled$/, '');
    const showImage = image && !(imageBase && body.includes(imageBase));
    const video = post.format === 'video' && !body.includes('<iframe') ? await getVideoEmbed(post.link) : '';

    return {
        title: decodeHtml(post.title.rendered),
        link: post.link,
        guid: post.link,
        description: renderDescription({
            image: showImage && !video ? image : undefined,
            video: video ? new URL(video, post.link).href : undefined,
            imageAlt: featured?.alt_text,
            body,
            premiumLink: isPremium ? post.link : undefined,
        }),
        pubDate: parseDate(`${post.date_gmt}Z`),
        updated: parseDate(`${post.modified_gmt}Z`),
        author: author || undefined,
        category: category.length ? category : undefined,
        image,
    };
};

export const route: Route = {
    path: '/:category?',
    name: 'Articles',
    url: 'www.electronicsforu.com',
    example: '/electronicsforu/news',
    parameters: {
        category: 'Category slug, the last part of a category URL such as `news`, `new-products` or `electronics-projects`. Leave empty for the latest articles from all categories.',
    },
    description: `Full-text articles from Electronics For You, via the site's WordPress API.

Some common categories:

| Electronics News | New Products | Tech Zone | Engineering Projects | Technology        | Market Verticals | Jobs & Careers | Press Releases |
| ---------------- | ------------ | --------- | -------------------- | ----------------- | ---------------- | -------------- | -------------- |
| news             | new-products | tech-zone | electronics-projects | technology-trends | market-verticals | career         | press-releases |

Video posts include the embedded YouTube or Vimeo player. EFY++ premium articles only include the part shown to visitors who are not logged in, followed by a note linking to the full article.`,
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
            source: ['www.electronicsforu.com/'],
            target: '/',
        },
        {
            source: ['www.electronicsforu.com/category/:category'],
            target: '/:category',
        },
        {
            source: ['www.electronicsforu.com/category/:parent/:category'],
            target: '/:category',
        },
    ],
    view: ViewType.Articles,
    handler,
};

async function handler(ctx): Promise<Data> {
    const slug = ctx.req.param('category');
    // The WordPress API serves at most 100 posts per page
    const limit = Math.min(getRouteLimit(ctx, 20), 100);
    const category = slug ? await getCategory(slug) : undefined;

    const posts = await ofetch<WpPost[]>(`${apiUrl}/posts`, {
        query: {
            per_page: limit,
            categories: category?.id,
            _embed: 'author,wp:term,wp:featuredmedia',
        },
    });

    const seen = new Set<string>();
    const uniquePosts = posts.filter((post) => !seen.has(post.link) && seen.add(post.link));
    const items = await pMap(uniquePosts, (post) => toItem(post), { concurrency: 5 });

    return {
        title: category ? `${decodeHtml(category.name)} - Electronics For You` : 'Electronics For You',
        description: category?.description ? decodeHtml(category.description) : 'Latest articles from Electronics For You',
        link: category?.link ?? rootUrl,
        language: 'en',
        item: items,
    };
}
