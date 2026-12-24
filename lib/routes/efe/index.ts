import { load } from 'cheerio';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://efe.com';
const apiUrl = 'https://public-api.wordpress.com/rest/v1.1/sites/efe.com/posts/';

const categories = {
    mundo: 'Mundo',
    espana: 'España',
    economia: 'Economía',
    cultura: 'Cultura',
    'ciencia-y-tecnologia': 'Ciencia y Tecnología',
    deportes: 'Deportes',
    salud: 'Salud',
    'medio-ambiente': 'Medio Ambiente',
    educacion: 'Educación',
    'euro-efe': 'EuroEFE',
} satisfies Record<string, string>;

export const route: Route = {
    path: '/:category?',
    name: 'Category',
    maintainers: ['mlkgrnt'],
    example: '/efe/mundo',
    parameters: {
        category: {
            description: 'Category slug, see table below. Defaults to mundo.',
            default: 'mundo',
        },
    },
    handler,
    categories: ['new-media'],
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
            source: ['efe.com/:category'],
            target: '/:category',
        },
    ],
};

interface Post {
    URL: string;
    title: string;
    content: string;
    date: string;
    modified?: string;
    featured_image?: string;
    author?: { name?: string };
    categories?: Record<string, { name: string; slug?: string }>;
    tags?: Record<string, { name: string }>;
}

interface PostsResponse {
    found: number;
    posts: Post[];
}

async function handler(ctx) {
    const category = ctx.req.param('category') || 'mundo';
    const pageUrl = `${rootUrl}/${category}/`;
    const { posts } = await ofetch<PostsResponse>(apiUrl, {
        query: {
            category,
            number: Math.min(getRouteLimit(ctx, 20), 100),
            fields: 'ID,title,URL,content,date,modified,author,featured_image,categories,tags',
        },
    });
    if (!posts?.length) {
        throw new InvalidParameterError(`Unknown EFE category: ${category}. Use a category slug from efe.com.`);
    }
    const items = posts.map((post) => {
        const $ = load(post.content);
        $('.auto-banner, script, style').remove();

        return {
            title: load(post.title).text(),
            link: post.URL,
            description: $('body').html(),
            pubDate: parseDate(post.date),
            updated: post.modified ? parseDate(post.modified) : undefined,
            author: post.author?.name,
            category: [...Object.values(post.categories ?? {}), ...Object.values(post.tags ?? {})].map((term) => term.name),
            image: post.featured_image,
        };
    });

    const categoryName = categories[category] || Object.values(posts[0].categories ?? {}).find((term) => term.slug === category)?.name || category;

    return {
        title: `EFE Noticias - ${categoryName}`,
        link: pageUrl,
        language: 'es' as const,
        item: items,
    };
}
