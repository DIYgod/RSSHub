import type { Context } from 'hono';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import type { FetchError } from 'ofetch';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const baseUrl = 'https://southseattleemerald.org';
const imageBaseUrl = 'https://media.assettype.com';

// `latest` is an alias for the site's "Latest Stories" collection
const aliases: Record<string, string> = {
    latest: 'latest-stories',
};

export const route: Route = {
    path: '/:section?',
    name: 'Section',
    url: 'southseattleemerald.org',
    example: '/southseattleemerald/latest',
    parameters: {
        section: {
            description: 'Section slug as it appears in the section URL, e.g. `news` for `https://southseattleemerald.org/news`',
            default: 'latest',
            options: [
                { value: 'latest', label: 'Latest Stories' },
                { value: 'news', label: 'News' },
                { value: 'community', label: 'Community' },
                { value: 'voices', label: 'Voices' },
                { value: 'arts-culture', label: 'Arts & Culture' },
            ],
        },
    },
    categories: ['new-media'],
    maintainers: ['abirck'],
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
            source: ['southseattleemerald.org/', 'southseattleemerald.org/collection/latest-stories'],
            target: '/latest',
        },
        {
            source: ['southseattleemerald.org/:section'],
            target: '/:section',
        },
    ],
    handler,
};

const imageUrl = (key: string) => `${imageBaseUrl}/${key}?auto=format%2Ccompress&fit=max`;

const flattenElements = (elements: any[] = []): any[] => elements.flatMap((element) => (element.type === 'composite' ? flattenElements(element['story-elements']) : [element]));

const renderElement = (element: any) => {
    switch (element.type) {
        case 'text':
            if (element.subtype === 'cta') {
                return null;
            }
            if (element.subtype === 'also-read') {
                const linked = element.metadata?.['linked-story'];
                return linked?.slug ? (
                    <p>
                        Also read: <a href={`${baseUrl}/${linked.slug}`}>{element.text}</a>
                    </p>
                ) : null;
            }
            return raw(element.text);
        case 'title':
            return <h2>{element.text}</h2>;
        case 'image':
            return element['image-s3-key'] ? (
                <figure>
                    <img src={imageUrl(element['image-s3-key'])} alt={element['alt-text'] || ''} />
                    <figcaption>{[element.title, element['image-attribution']].filter(Boolean).join(' ')}</figcaption>
                </figure>
            ) : null;
        case 'jsembed':
            return element['embed-js'] ? raw(Buffer.from(element['embed-js'], 'base64').toString()) : null;
        case 'youtube-video':
            return element['embed-url'] ? <iframe src={element['embed-url']} width="560" height="315" frameborder="0" allowfullscreen></iframe> : null;
        case 'file':
            return element.url ? (
                <p>
                    <a href={element.url}>{element['file-name'] || element.url}</a>
                </p>
            ) : null;
        default:
            return null;
    }
};

const renderStory = (story: any): DataItem => {
    const heroKey = story['hero-image-s3-key'];
    const heroCaption = [story['hero-image-caption'], story['hero-image-attribution']].filter(Boolean).join(' ');
    const elements = (story.cards ?? []).flatMap((card) => flattenElements(card['story-elements']));

    return {
        title: story.headline,
        link: story.url || `${baseUrl}/${story.slug}`,
        author: story.authors?.map((author) => author.name).join(', ') || story['author-name'],
        pubDate: parseDate(story['first-published-at'] || story['published-at']),
        updated: story['last-published-at'] ? parseDate(story['last-published-at']) : undefined,
        category: story.tags?.map((tag) => tag.name),
        image: heroKey ? imageUrl(heroKey) : undefined,
        description: renderToString(
            <>
                {story.subheadline ? (
                    <p>
                        <em>{story.subheadline}</em>
                    </p>
                ) : null}
                {heroKey ? (
                    <figure>
                        <img src={imageUrl(heroKey)} alt={story['hero-image-alt-text'] || ''} />
                        {heroCaption ? <figcaption>{heroCaption}</figcaption> : null}
                    </figure>
                ) : null}
                {elements.map((element) => renderElement(element))}
            </>
        ),
    };
};

async function handler(ctx: Context) {
    const section = ctx.req.param('section') ?? 'latest';
    const slug = aliases[section] ?? section;
    const limit = Number(ctx.req.query('limit')) || 20;

    let collection;
    try {
        collection = await ofetch(`${baseUrl}/api/v1/collections/${slug}`, {
            query: { limit },
        });
    } catch (error) {
        if ((error as FetchError).response?.status === 404) {
            throw new InvalidParameterError(`Unknown South Seattle Emerald section: ${section}`);
        }
        throw error;
    }

    const items = (collection.items ?? []).filter((item) => item.type === 'story' && item.story).map((item) => renderStory(item.story));

    return {
        title: `${collection.name} | South Seattle Emerald`,
        description: collection.summary || undefined,
        link: slug === 'latest-stories' ? `${baseUrl}/collection/latest-stories` : `${baseUrl}/${section}`,
        language: 'en' as const,
        item: items,
    };
}
