import type { Context } from 'hono';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { GhostPost, SanityPost } from './templates/description';
import { renderGhostDescription, renderSanityDescription } from './templates/description';

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'cohere.com/blog',
    maintainers: ['Loongphy', 'ljh12138164'],
    handler,
    example: '/cohere/blog',
    parameters: {},
    description:
        'Full-text articles from the Cohere Blog (merging both official CMS sources), including key takeaways, formulas, FAQs, code blocks, tables, and embedded media. Fetches 20 entries by default; use the common `limit` query parameter (1-100) to adjust.',
    zh: {
        name: '博客',
        parameters: {},
        description: '合并读取 Cohere 官方博客双 CMS 接口获取英文全文，包含要点总结、公式、FAQ 问答、代码块、表格与内嵌媒体。默认获取 20 篇，可通过通用 `limit` 参数（1-100）调整条数。',
    },
    categories: ['blog'],
    view: ViewType.Articles,
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportRadar: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['cohere.com/blog', 'cohere.com/blog/:slug'],
            target: '/blog',
        },
    ],
};

async function handler(ctx: Context): Promise<Data> {
    const limit = Math.min(getRouteLimit(ctx, 20), 100);
    const groqQuery = `*[_type == "blogPost" && defined(slug.current) && string::startsWith(slug.current, "blog/") && (!defined(language) || language == "en-US")] | order(coalesce(date, _createdAt) desc) [0...${limit}] {
        title,
        subtitle,
        "slug": slug.current,
        date,
        "authors": authorReferences[]->fullName,
        "tags": tagReferences[]->tag,
        "heroUrl": heroImage.file.asset->url,
        "heroAlt": coalesce(heroImage.file.altText, heroImage.alt, seoTitle),
        "ogUrl": openGraphImage.asset->url,
        keyTakeaways,
        body[]{
            ...,
            _type == "image" => { ..., "url": coalesce(url, asset->url, file.asset->url) },
            _type == "embeddedVideo" => { ..., "posterUrl": fallbackImage.file.asset->url, "playbackId": video.asset->playbackId },
            _type == "audioEmbed" => { ..., "audioUrl": file.asset->url }
        }
    }`;

    const [sanityRes, ghostRes] = await Promise.all([
        ofetch<{ result: SanityPost[] }>('https://rjtqmwfu.apicdn.sanity.io/v2023-05-03/data/query/web3-prod', {
            query: { query: groqQuery },
        }),
        ofetch<{ posts: GhostPost[] }>('https://cohere-ai.ghost.io/ghost/api/content/posts', {
            query: {
                key: '572d288a9364f8e4186af1d60a',
                limit,
                include: ['authors', 'tags'],
                filter: 'tag:-hash-hidden+tag:-llmu',
            },
        }),
    ]);

    const sanitySlugs = new Set(sanityRes.result.map((post) => post.slug));
    const items = [
        ...sanityRes.result.map((post) => ({
            title: post.title,
            link: `https://cohere.com/${post.slug}`,
            description: renderSanityDescription(post),
            pubDate: parseDate(post.date),
            author: post.authors.join(', '),
            category: post.tags.flat(),
            image: post.ogUrl ?? post.heroUrl ?? undefined,
        })),
        ...ghostRes.posts
            .filter((post) => !sanitySlugs.has(`blog/${post.slug}`))
            .map((post) => ({
                title: post.title,
                link: `https://cohere.com/blog/${post.slug}`,
                description: renderGhostDescription(post),
                pubDate: parseDate(post.published_at),
                author: post.authors.map((author) => author.name).join(', '),
                category: post.tags.filter((tag) => !tag.name.startsWith('#')).map((tag) => tag.name),
                image: post.og_image ?? post.feature_image,
            })),
    ];

    return {
        title: 'The Cohere Blog',
        link: 'https://cohere.com/blog',
        language: 'en',
        item: items.toSorted((a, b) => b.pubDate!.epochMilliseconds - a.pubDate!.epochMilliseconds).slice(0, limit),
    };
}
