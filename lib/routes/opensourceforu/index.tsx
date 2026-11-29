import { decodeHTML } from 'entities';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const baseUrl = 'https://www.opensourceforu.com';
const apiUrl = `${baseUrl}/wp-json/wp/v2`;

type Term = {
    id: number;
    name: string;
    slug: string;
    link: string;
    taxonomy: string;
};

type Post = {
    link: string;
    date_gmt: string;
    modified_gmt: string;
    title: { rendered: string };
    content: { rendered: string };
    _embedded?: {
        author?: Array<{ name: string }>;
        'wp:featuredmedia'?: Array<{ source_url: string; alt_text?: string; caption?: { rendered: string } }>;
        'wp:term'?: Term[][];
    };
};

export const route: Route = {
    path: '/:category?',
    name: 'Articles',
    url: 'www.opensourceforu.com',
    example: '/opensourceforu/news',
    parameters: {
        category: 'Category slug, the last part of a category page URL, e.g. `news` for `/category/types-of-content/news/`. All articles by default.',
    },
    description: `Full-text articles from the site's WordPress API, 20 items by default.

Common category slugs:

| News | Developers | For U & Me | Admin | How-Tos | Basics | Expert Users | Interviews | Reviews | Headlines |
| ---- | ---------- | ---------- | ----- | ------- | ------ | ------------ | ---------- | ------- | --------- |
| news | developers | everyone   | admin | how-tos | basics | power-users  | interviews | reviews | headlines |`,
    categories: ['programming'],
    view: ViewType.Articles,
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
            source: ['www.opensourceforu.com/'],
            target: '',
        },
        {
            source: ['www.opensourceforu.com/category/:category'],
            target: '/:category',
        },
        {
            source: ['www.opensourceforu.com/category/:parent/:category'],
            target: '/:category',
        },
    ],
    maintainers: ['Rjnishant530'],
    handler,
};

const getCategory = (slug: string) =>
    cache.tryGet<Term>(`opensourceforu:category:${slug}`, async () => {
        const categories = await ofetch<Term[]>(`${apiUrl}/categories`, {
            query: { slug, _fields: 'id,name,slug,link' },
        });
        if (!categories.length) {
            throw new InvalidParameterError(`Unknown category "${slug}". Use the last part of a category page URL on ${baseUrl}, e.g. "news".`);
        }
        return categories[0];
    });

const renderDescription = (post: Post) => {
    const cover = post._embedded?.['wp:featuredmedia']?.[0];
    const caption = cover?.caption?.rendered;
    return renderToString(
        <>
            {cover?.source_url ? (
                <figure>
                    <img src={cover.source_url} alt={cover.alt_text} />
                    {caption ? <figcaption>{raw(caption)}</figcaption> : null}
                </figure>
            ) : null}
            {raw(post.content.rendered)}
        </>
    );
};

const parsePost = (post: Post): DataItem => {
    const terms = post._embedded?.['wp:term']?.flat() ?? [];
    const category = [...new Set(terms.filter((term) => term.taxonomy === 'category' || term.taxonomy === 'post_tag').map((term) => decodeHTML(term.name)))];
    const authors = post._embedded?.author?.map((author) => author.name).filter(Boolean);

    return {
        title: decodeHTML(post.title.rendered),
        link: post.link,
        description: renderDescription(post),
        pubDate: parseDate(`${post.date_gmt}Z`),
        updated: parseDate(`${post.modified_gmt}Z`),
        author: authors?.length ? authors.join(', ') : undefined,
        category: category.length ? category : undefined,
        image: post._embedded?.['wp:featuredmedia']?.[0]?.source_url,
    };
};

async function handler(ctx): Promise<Data> {
    const slug = ctx.req.param('category');
    const limit = getRouteLimit(ctx, 20);
    const category = slug ? await getCategory(slug) : undefined;

    const posts = await ofetch<Post[]>(`${apiUrl}/posts`, {
        query: {
            per_page: Math.min(limit, 100),
            _embed: 'author,wp:term,wp:featuredmedia',
            ...(category && { categories: category.id }),
        },
    });

    const seen = new Set<string>();
    const items = posts.map((post) => parsePost(post)).filter((item) => item.link && !seen.has(item.link) && seen.add(item.link));

    return {
        title: category ? `${decodeHTML(category.name)} - Open Source For You` : 'Open Source For You',
        link: category?.link ?? baseUrl,
        language: 'en',
        image: `${baseUrl}/wp-content/uploads/2024/07/cropped-OpenSource-logo-1-192x192.jpg`,
        item: items,
    };
}
