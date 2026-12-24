import { load } from 'cheerio';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderPostDescription } from './templates/description';
import type { PostEntry, RichTextNode, SherwoodNextData, SherwoodNextDataPayload } from './utils';
import { getImageSrc } from './utils';

const hasUnresolvedLinks = (node: RichTextNode | undefined): boolean => {
    if (!node) {
        return false;
    }
    if ((node.nodeType === 'embedded-entry-block' || node.nodeType === 'embedded-entry-inline') && !node.data?.target?.fields) {
        return true;
    }
    return node.content?.some((child) => hasUnresolvedLinks(child)) ?? false;
};

const resolvePost = async (link: string, entry: PostEntry, buildId: string | undefined): Promise<PostEntry> => {
    const articleFields = entry.fields?.article?.fields;
    if ([articleFields?.bodyContentAboveTheFold, articleFields?.bodyContent, articleFields?.bodyContentBelowTheFold].some((node) => hasUnresolvedLinks(node))) {
        const detail = await ofetch<SherwoodNextDataPayload>(`https://sherwood.news/_next/data/${buildId}${new URL(link).pathname.slice(0, -1)}.json`);
        return detail.pageProps?.post ?? entry;
    }
    return entry;
};

async function handler(ctx): Promise<Data> {
    const html = await ofetch('https://sherwood.news');
    const $ = load(html);
    const nextData: SherwoodNextData = JSON.parse($('script#__NEXT_DATA__').text());
    const pageProps = nextData.props?.pageProps;

    const posts = new Map(
        [...(pageProps?.mostRecent ?? []), ...(pageProps?.feedResponse?.feedItems ?? [])]
            .map((raw) => ('entry' in raw ? raw.entry : (raw as PostEntry)))
            .filter((entry) => entry?.sys?.contentType?.sys?.id === 'post')
            .map((entry) => [`https://sherwood.news/${entry?.fields?.primaryCategory?.fields?.slug}/${entry?.fields?.slug}/`, entry as PostEntry])
    );

    const items = await pMap(
        [...posts].toSorted(([, a], [, b]) => (b.sys?.createdAt ?? '').localeCompare(a.sys?.createdAt ?? '')).slice(0, getRouteLimit(ctx, 20)),
        ([link, listEntry]) =>
            cache.tryGet(link, async () => {
                const entry = await resolvePost(link, listEntry, nextData.buildId);
                const articleFields = entry.fields?.article?.fields;
                const { createdAt, updatedAt } = entry.sys ?? {};
                return {
                    title: entry.fields?.hed ?? '',
                    link,
                    description: renderPostDescription(entry),
                    pubDate: createdAt ? parseDate(createdAt) : undefined,
                    updated: updatedAt ? parseDate(updatedAt) : undefined,
                    author: entry.fields?.authors?.map((author) => author.fields?.name).join(', '),
                    category: [...new Set([entry.fields?.primaryCategory?.fields?.title ?? '', ...(entry.metadata?.tags ?? []).map((tag) => tag.sys?.id ?? '')])],
                    image: getImageSrc(articleFields?.image ?? articleFields?.assetMedia),
                };
            }),
        { concurrency: 2 }
    );

    return {
        title: 'Sherwood News',
        description: 'Latest full-text stories from Sherwood News across markets, business, power, and culture.',
        link: 'https://sherwood.news',
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/news',
    name: 'News',
    url: 'sherwood.news',
    example: '/sherwood/news',
    categories: ['finance'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Latest full-text stories from Sherwood News (`sherwood.news`), preserving embedded charts, images, and stock ticker references.',
    zh: {
        name: '资讯',
        description: '获取 Sherwood News 最新全文资讯文章（`sherwood.news`），完整还原内嵌图表、图片与股票代码标识。',
    },
    radar: [
        {
            source: ['sherwood.news', 'sherwood.news/:category', 'sherwood.news/:category/:slug'],
            target: '/news',
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    handler,
};
