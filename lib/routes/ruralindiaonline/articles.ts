import type { Context } from 'hono';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { formatDate, parseDate } from '@/utils/time';

import type { ContentBlock } from './templates/article';
import { renderArticle } from './templates/article';
import type { Media, Relation } from './utils';
import { apiUrl, flatten, getMediaUrl, rootUrl } from './utils';

interface Article {
    Title: string;
    Strap?: string | null;
    slug: string;
    Original_published_date?: string | null;
    publishedAt?: string | null;
    youtube_url?: string | null;
    Cover_image?: Media;
    Authors?: Array<{
        author_name?: { data: { attributes: { Name: string } } | null };
        author_role?: { data: { attributes: { Name: string } } | null };
    }>;
    categories?: Relation<{ Title: string }>;
    Modular_Content?: ContentBlock[];
}

const imageFields = { fields: ['url', 'alternativeText'] };
const credits = { fields: ['Name'] };

export const route: Route = {
    path: '/articles',
    name: 'Articles',
    url: 'ruralindiaonline.org/articles',
    example: '/ruralindiaonline/articles',
    description: 'The latest English stories from PARI, with the full article text, photographs with captions and embedded videos.',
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
            source: ['ruralindiaonline.org/articles'],
            target: '/articles',
        },
    ],
    view: ViewType.Articles,
    handler,
};

async function handler(ctx: Context): Promise<Data> {
    const limit = getRouteLimit(ctx, 20);
    const response = await ofetch<{ data: Array<{ attributes: Article }> }>(`${apiUrl}/articles`, {
        query: flatten(
            {
                Cover_image: imageFields,
                Authors: { populate: { author_name: { fields: ['Name'] }, author_role: { fields: ['Name'] } } },
                categories: { fields: ['Title'] },
                // Strapi only returns the dynamic zone components that are listed here, each with the media it needs
                Modular_Content: {
                    on: {
                        'modular-content.text': { populate: '*' },
                        'modular-content.columnar-images-with-text': { populate: { Images: { populate: { image: imageFields } } } },
                        'modular-content.full-width-image': { populate: { full_width_image: imageFields, credits } },
                        'modular-content.single-caption-mul-img': { populate: { images: { populate: { image: imageFields } }, credits } },
                        'modular-content.text-quote-image': { populate: { Image: imageFields, credits, content: '*' } },
                        'modular-content.columnar-text': { populate: '*' },
                        'modular-content.video-embed-url': { populate: '*' },
                        'modular-content.video-with-quote': { populate: '*' },
                        'modular-content.audio-embed-url': { populate: '*' },
                        'modular-content.page-reference-with-text': { populate: { article: { fields: ['Title', 'slug'] } } },
                    },
                },
            },
            'populate',
            {
                locale: 'en',
                'sort[0]': 'Original_published_date:desc',
                'pagination[page]': '1',
                'pagination[pageSize]': String(limit),
            }
        ),
    });

    const items = response.data.map(({ attributes: article }): DataItem => {
        const cover = getMediaUrl(article.Cover_image);
        const category = article.categories?.data.map((entry) => entry.attributes.Title);
        const published = parseDate(article.publishedAt!);
        const people = (article.Authors ?? [])
            .map((entry) => ({ name: entry.author_name?.data?.attributes.Name.trim(), role: entry.author_role?.data?.attributes.Name ?? '' }))
            .filter((entry): entry is { name: string; role: string } => Boolean(entry.name));
        const writers = people.filter((entry) => /author|reporter/i.test(entry.role));
        return {
            title: article.Title,
            link: `${rootUrl}/article/${article.slug}`,
            description: renderArticle({
                strap: article.Strap,
                cover,
                youtubeUrl: article.youtube_url,
                blocks: article.Modular_Content ?? [],
            }),
            // Prefer the exact publishing time when it falls on the editorial date (in IST), otherwise use the editorial date
            pubDate: published && formatDate(published, 'YYYY-MM-DD', 5.5) === article.Original_published_date ? published : parseDate(article.Original_published_date!, 5.5),
            author: (writers.length ? writers : people.slice(0, 1)).map((entry) => entry.name).join(', '),
            category: category?.length ? category : undefined,
            image: cover,
        };
    });

    return {
        title: "Articles - People's Archive of Rural India",
        description: 'Stories from PARI, a living journal and archive of everyday rural India',
        link: `${rootUrl}/articles`,
        language: 'en',
        item: items,
    };
}
