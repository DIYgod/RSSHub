import type { Context } from 'hono';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { Block, ImageField } from './utils';
import { imageUrl, portableTextProjection, postUrl, querySanity, render, renderBlocks, rootUrl } from './utils';

interface Post {
    title: string;
    slug: string;
    publishedAt: string;
    image?: ImageField;
    authors?: Array<string | null> | null;
    tags?: Array<string | null> | null;
    body?: Block[] | null;
}

export const route: Route = {
    path: '/',
    name: 'Blog',
    url: 'stackoverflow.blog',
    example: '/stackoverflow-blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['Rjnishant530'],
    description:
        'Full-text version of the official blog feed (<https://stackoverflow.blog/feed>), which only carries summaries. Includes the same posts, with podcast and video embeds. Fetches 20 posts by default; use the `limit` parameter for more.',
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
            source: ['stackoverflow.blog/', 'stackoverflow.blog/feed'],
            target: '/',
        },
    ],
    handler,
};

async function handler(ctx: Context) {
    const limit = getRouteLimit(ctx, 20);

    // Same selection and order as the site's own RSS feed
    const posts = await querySanity<Post[]>(
        `*[_type == "blogPost" && visible == true && publishedAt < now()] | order(publishedAt desc)[0...$limit]{
            title,
            "slug": slug.current,
            publishedAt,
            image,
            "authors": author[]->name,
            "tags": tags[]->title,
            body[]${portableTextProjection}
        }`,
        { limit }
    );

    const item = posts.map((post) => {
        const cover = imageUrl(post.image);
        const body = post.body ?? [];
        return {
            title: post.title,
            link: postUrl(post.slug, post.publishedAt),
            description: render(
                <>
                    {cover && body[0]?._type !== 'image' ? (
                        <figure>
                            <img src={cover} alt={post.image?.alt ?? ''} />
                        </figure>
                    ) : null}
                    {renderBlocks(body)}
                </>
            ),
            pubDate: parseDate(post.publishedAt),
            author: post.authors?.filter(Boolean).join(', ') || undefined,
            category: post.tags?.filter((tag): tag is string => Boolean(tag)),
            image: cover,
        };
    });

    return {
        title: 'Stack Overflow Blog',
        description: 'Essays, opinions, and advice on the act of computer programming from Stack Overflow.',
        link: `${rootUrl}/`,
        language: 'en' as const,
        item,
    };
}
