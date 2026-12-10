import { config } from '@/config';
import ConfigNotFoundError from '@/errors/types/config-not-found';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import { evaluateScriptData } from '@/utils/evaluate-script';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const contentFilterMap = {
    nonplus: 'regular_content',
    plus: 'content_plus',
} as const;

const contentTypeMap = {
    article: 'article',
    audio: 'audio',
    document: 'document',
    live: 'live_stream',
    live_stream: 'live_stream',
    pdf: 'document',
    podcast: 'audio',
    podcasts: 'audio',
    video: 'video',
} as const;

const rootUrl = 'https://locals.com';
const assetLookupConcurrency = 5;

type AssetActionLookup = {
    hasFeedPosts: boolean;
    serverId?: string;
};

type ContentFilter = keyof typeof contentFilterMap;
type ContentType = keyof typeof contentTypeMap;

type LocalsPost = {
    audios?: Array<{
        preview?: string;
    }>;
    author_name?: string;
    author_username?: string;
    content_plus?: {
        enabled?: boolean;
    };
    content_type?: string;
    photos?: Array<{
        sizes?: {
            full?: {
                url?: string;
            };
            thumb?: {
                url?: string;
            };
        };
    }>;
    post_date?: string;
    published?: string;
    previews?: Array<{
        first_frame_url?: string;
        url?: string;
    }>;
    share_url?: string;
    subtitle?: string;
    text?: string;
    title?: string;
    is_content?: boolean;
    videos?: Array<{
        preview?: string;
        source?: string;
    }>;
};

type LocalsResponse = {
    code: string;
    data: LocalsPost[];
};

type FeedRequestArgs = {
    communityId: number;
    contentType: string | undefined;
    filter: string;
    order: string;
    page: number;
    pageSize: number;
};

type LocalsCommunityInfo = {
    description?: string;
    design?: {
        image?: {
            big?: string;
            thumb?: string;
        };
    };
    hashtag: string;
    id: number;
    title: string;
};

export const route: Route = {
    path: '/content/:community/:option1?/:option2?',
    categories: ['social-media'],
    example: '/locals/content/mattfradd/video',
    parameters: {
        community: 'Community slug from `locals.com/:community/feed?mode=content`',
        option1: 'Filter or content type. Filters: `plus`, `nonplus`. Content types: `video`, `live`, `audio`, `podcast`, `article`, `document`, `pdf`',
        option2: 'Content type when `option1` is a filter',
    },
    description: 'Fetches the Locals content library with an authenticated session cookie. By default it merges regular content and content+ posts, and it can be filtered by access tier and media type.',
    features: {
        requireConfig: [
            {
                name: 'LOCALS_SESSION',
                description: 'The value of the `locals2.v3.session` cookie after logging in to Locals',
            },
        ],
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['locals.com/:community/feed'],
            target: '/content/:community',
        },
    ],
    name: 'Content Feed',
    maintainers: ['luckycold'],
    handler,
};

function getCookieHeader(session: string) {
    return [`locals2.v3.session=${session}`, 'locals.preferLocals2=false', 'locals2.v3.locale.actual=en-us%2Cen', 'locals2.v3.locale.inferred=en'].join('; ');
}

function getRequestHeaders(session: string) {
    return {
        Cookie: getCookieHeader(session),
    };
}

function extractAssetUrls(html: string) {
    return [
        ...new Set(
            html
                .matchAll(/\/_build\/assets\/[^"'\s>]+\.js/g)
                .toArray()
                .map((match) => match[0])
        ),
    ];
}

function extractFeedActionId(asset: string) {
    const symbol = /getFeedPosts:([A-Za-z_$][\w$]*)/.exec(asset)?.[1];
    if (!symbol) {
        return;
    }

    // The server-function factory name is minified (currently `s`), so match any identifier.
    const escapedSymbol = symbol.replaceAll('$', String.raw`\$`);
    const match = new RegExp(String.raw`(?<![\w$])${escapedSymbol}=[A-Za-z_$][\w$]*\(\(\)=>\{\},"([^"]+)","([^"]+)"\)`).exec(asset);
    if (!match) {
        return;
    }

    return `${match[1]}#${match[2]}`;
}

const encodeNumber = (value: number) => ({ t: 0, s: value });
const encodeString = (value: string) => ({ t: 1, s: value });

function createRequestBody(args: FeedRequestArgs) {
    const fields = {
        communityId: encodeNumber(args.communityId),
        contentType: args.contentType === undefined ? undefined : encodeString(args.contentType),
        filter: encodeString(args.filter),
        order: encodeString(args.order),
        page: encodeNumber(args.page),
        pageSize: encodeNumber(args.pageSize),
    };
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined);

    return JSON.stringify({
        f: 31,
        m: [],
        t: {
            a: [
                {
                    i: 1,
                    o: 0,
                    p: {
                        k: entries.map(([key]) => key),
                        s: entries.length,
                        v: entries.map(([, value]) => value),
                    },
                    t: 10,
                },
            ],
            i: 0,
            l: 1,
            o: 0,
            t: 9,
        },
    });
}

async function parseUnknownResponse<T>(body: string, instanceId: string): Promise<T> {
    // The response is seroval-serialized data, so read it instead of executing it. A full page of posts needs more than the default step budget.
    const value = await evaluateScriptData<T | undefined>(body, `$R[${JSON.stringify(instanceId)}][0]`, 100000);
    if (!value) {
        throw new Error('Unable to decode the Locals server response.');
    }

    return value;
}

function extractCommunityInfo(html: string, community: string) {
    const markerIndex = html.indexOf(`hashtag:"${community}"`);
    if (markerIndex === -1) {
        throw new Error('Unable to resolve the Locals community metadata.');
    }

    const context = html.slice(Math.max(0, markerIndex - 200), markerIndex + 1200);
    const idMatch = /id:(\d+)/.exec(context);
    const titleMatch = /title:"([^"]+)"/.exec(context);
    const descriptionMatch = /description:"([^"]*)"/.exec(context);
    const imageMatch = /image:\$R\[\d+\]=\{big:"([^"]*)",thumb:"([^"]*)"/.exec(context);

    if (!idMatch || !titleMatch) {
        throw new Error('Unable to resolve the Locals community metadata.');
    }

    return {
        description: descriptionMatch?.[1],
        design: {
            image: {
                big: imageMatch?.[1],
                thumb: imageMatch?.[2],
            },
        },
        hashtag: community,
        id: Number(idMatch[1]),
        title: titleMatch[1],
    } satisfies LocalsCommunityInfo;
}

function fetchContentPage(community: string, session: string) {
    return cache.tryGet(`locals:content-page:${community}`, () => ofetch(`${rootUrl}/${encodeURIComponent(community)}/feed?mode=content`, { headers: getRequestHeaders(session) }));
}

function inspectAssetForFeedActionId(assetUrl: string, session: string) {
    return cache.tryGet<AssetActionLookup>(`locals:asset-action:${assetUrl}`, async () => {
        const assetContent = await ofetch(new URL(assetUrl, rootUrl).href, {
            headers: getRequestHeaders(session),
            responseType: 'text',
        });
        if (!assetContent.includes('getFeedPosts:')) {
            return { hasFeedPosts: false };
        }

        const serverId = extractFeedActionId(assetContent);
        return serverId ? { hasFeedPosts: true, serverId } : { hasFeedPosts: true };
    });
}

async function findFeedActionId(assetUrls: string[], session: string): Promise<AssetActionLookup> {
    let nextIndex = 0;
    let found: AssetActionLookup | undefined;
    let hasFeedPosts = false;

    const runWorker = async (): Promise<void> => {
        if (found || nextIndex >= assetUrls.length) {
            return;
        }

        const assetUrl = assetUrls[nextIndex++];
        const result = await inspectAssetForFeedActionId(assetUrl, session);
        if (result.hasFeedPosts) {
            hasFeedPosts = true;
            if (result.serverId) {
                found = result;
                return;
            }
        }

        return runWorker();
    };

    const workerCount = Math.min(assetLookupConcurrency, assetUrls.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    return found ?? { hasFeedPosts };
}

function resolveActionIds(community: string, session: string) {
    return cache.tryGet(`locals:action-ids:${community}`, async () => {
        const html = await fetchContentPage(community, session);
        const assetUrls = extractAssetUrls(html);
        // Chunk names follow one of their bundled modules (was serverApi-<hash>.js, now e.g. ProfileAvatarGroup-<hash>.js).
        // Check the historical chunk name first, then fall back to searching remaining assets by content.
        const serverApiAssets = assetUrls.filter((assetUrl) => assetUrl.includes('/serverApi-'));
        const fallbackAssets = assetUrls.filter((assetUrl) => !assetUrl.includes('/serverApi-'));
        let hasFeedPosts = false;

        if (serverApiAssets.length > 0) {
            const fastPathResult = await findFeedActionId(serverApiAssets, session);
            if (fastPathResult.serverId) {
                return fastPathResult.serverId;
            }
            hasFeedPosts ||= fastPathResult.hasFeedPosts;
        }

        const fallbackResult = await findFeedActionId(fallbackAssets, session);
        if (fallbackResult.serverId) {
            return fallbackResult.serverId;
        }
        hasFeedPosts ||= fallbackResult.hasFeedPosts;

        throw new Error(hasFeedPosts ? 'Unable to discover the current Locals feed action id.' : 'Unable to locate the Locals asset that defines getFeedPosts.');
    });
}

function getImage(post: LocalsPost) {
    return post.photos?.[0]?.sizes?.full?.url || post.photos?.[0]?.sizes?.thumb?.url || post.previews?.[0]?.url || post.previews?.[0]?.first_frame_url || post.videos?.[0]?.preview || post.audios?.[0]?.preview;
}

function getTitle(post: LocalsPost) {
    const textFallback = post.text
        ?.replaceAll(/<[^>]+>/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .find(Boolean);
    return post.title || post.subtitle || textFallback || post.share_url || 'Locals post';
}

function renderDescription(image: string | undefined, description: string | undefined) {
    if (image && description) {
        return `<p><img src="${image}"></p>${description}`;
    }

    if (image) {
        return `<p><img src="${image}"></p>`;
    }

    return description;
}

function mapPostToItem(post: LocalsPost): DataItem | null {
    const image = getImage(post);
    const hasBodyContent = Boolean(post.text || image || post.photos?.length || post.videos?.length || post.audios?.length);

    if (!post.share_url || (!post.is_content && post.content_type === 'no_content' && !hasBodyContent)) {
        return null;
    }

    const contentType = post.content_type && post.content_type !== 'no_content' ? [post.content_type] : [];
    const accessType = post.content_plus?.enabled ? ['content_plus'] : ['content'];

    return {
        author: post.author_name || post.author_username,
        category: [...accessType, ...contentType],
        description: renderDescription(image, post.text),
        image,
        itunes_item_image: image,
        link: post.share_url,
        pubDate: post.published ? parseDate(post.published) : post.post_date ? parseDate(post.post_date) : undefined,
        title: getTitle(post),
    };
}

function parseOptions(option1: string | undefined, option2: string | undefined) {
    const values = [option1, option2].filter((value): value is string => Boolean(value));
    const hasFilter = (value: string): value is ContentFilter => Object.hasOwn(contentFilterMap, value);
    const hasContentType = (value: string): value is ContentType => Object.hasOwn(contentTypeMap, value);
    const filter = values.find((value) => hasFilter(value));
    const contentType = values.find((value) => hasContentType(value));
    const unknown = values.find((value) => !hasFilter(value) && !hasContentType(value));

    if (unknown) {
        throw new Error('Invalid Locals content route option. Supported filters are `plus` and `nonplus`, and supported content types are `video`, `live`, `audio`, `podcast`, `article`, `document`, and `pdf`.');
    }

    return {
        contentType: contentType ? contentTypeMap[contentType] : undefined,
        filter,
    };
}

async function requestServerFunction<T>(session: string, id: string, key: string, args: FeedRequestArgs) {
    const response = await ofetch.raw(`${rootUrl}/_server`, {
        body: createRequestBody(args),
        headers: {
            'Content-Type': 'application/json',
            ...getRequestHeaders(session),
            'X-Server-Id': id,
            'X-Server-Instance': key,
        },
        method: 'POST',
        responseType: 'text',
    });

    if (!response.ok) {
        throw new Error(`Unable to access the Locals server function (${response.status}).`);
    }

    return parseUnknownResponse<T>(response._data!, key);
}

function fetchCommunityInfo(community: string, session: string) {
    return cache.tryGet(`locals:community:${community}`, async () => {
        const html = await fetchContentPage(community, session);
        return extractCommunityInfo(html, community);
    });
}

async function fetchFeedData(communityId: number, community: string, session: string, serverId: string, filter: ContentFilter | undefined, contentType: string | undefined) {
    const requestFilter = filter ? contentFilterMap[filter] : undefined;
    const filters = requestFilter ? [requestFilter] : Object.values(contentFilterMap);

    const responses = await Promise.all(
        filters.map((currentFilter) =>
            cache.tryGet(`locals:data:${communityId}:${community}:${currentFilter}:${contentType ?? 'all'}`, () =>
                requestServerFunction<LocalsResponse>(session, serverId, `server-fn:rsshub-${community}-${currentFilter}-${contentType ?? 'all'}`, {
                    communityId,
                    contentType,
                    filter: currentFilter,
                    order: 'recent',
                    page: 1,
                    pageSize: 20,
                })
            )
        )
    );

    const items = new Map<string, DataItem>();

    for (const response of responses) {
        for (const post of response.data) {
            const item = mapPostToItem(post);
            if (!item?.link) {
                continue;
            }

            if (!items.has(item.link)) {
                items.set(item.link, item);
                continue;
            }

            const existing = items.get(item.link);
            if (!existing) {
                continue;
            }
            existing.category = [...new Set([...[existing.category ?? []].flat(), ...[item.category ?? []].flat()])];
            existing.description ||= item.description;
            existing.itunes_item_image ||= item.itunes_item_image;
        }
    }

    return items.values().toArray();
}

async function handler(ctx) {
    const { community, option1, option2 } = ctx.req.param();

    if (!config.locals?.session) {
        throw new ConfigNotFoundError('Locals RSS is disabled due to the lack of <a href="https://docs.rsshub.app/deploy/config#route-specific-configurations">relevant config</a>');
    }

    const { contentType, filter } = parseOptions(option1, option2);
    const serverId = await resolveActionIds(community, config.locals.session);
    const communityInfo = await fetchCommunityInfo(community, config.locals.session);
    const items = await fetchFeedData(communityInfo.id, community, config.locals.session, serverId, filter, contentType);

    return {
        description: `Locals content feed for ${communityInfo.title}${filter ? ` (${filter})` : ''}${contentType ? ` (${contentType})` : ''}`,
        image: communityInfo.design?.image?.big || communityInfo.design?.image?.thumb,
        item: items,
        link: `https://locals.com/${community}/feed?mode=content${contentType ? `&content=${contentType}` : ''}`,
        title: `Locals - ${communityInfo.title}`,
    };
}
