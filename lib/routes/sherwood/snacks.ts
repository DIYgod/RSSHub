import { load } from 'cheerio';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderNewsletterDescription } from './templates/description';
import type { SherwoodNextData, SherwoodNextDataPayload } from './utils';
import { getImageSrc } from './utils';

async function handler(ctx): Promise<Data> {
    const html = await ofetch('https://sherwood.news/snacks');
    const $ = load(html);
    const nextData: SherwoodNextData = JSON.parse($('script#__NEXT_DATA__').text());

    const items = await pMap(
        (nextData.props?.pageProps?.newsletters ?? []).slice(0, getRouteLimit(ctx, 10)),
        (listEntry) => {
            const slug = listEntry.fields?.slug;
            const link = `https://sherwood.news/snacks/newsletters/${slug}/`;
            return cache.tryGet(link, async () => {
                const detail = await ofetch<SherwoodNextDataPayload>(`https://sherwood.news/_next/data/${nextData.buildId}/snacks/newsletters/${slug}.json`);
                const entry = detail.pageProps?.newsletter ?? listEntry;
                return {
                    title: entry.fields?.title ?? '',
                    link,
                    description: renderNewsletterDescription(entry),
                    pubDate: entry.fields?.publishedAt ? parseDate(entry.fields.publishedAt) : undefined,
                    updated: entry.sys?.updatedAt ? parseDate(entry.sys.updatedAt) : undefined,
                    image: getImageSrc(entry.fields?.openingAssetMedia),
                };
            });
        },
        { concurrency: 2 }
    );

    return {
        title: 'Sherwood Snacks',
        description: 'Daily markets, business, and financial culture newsletter from Sherwood News.',
        link: 'https://sherwood.news/snacks',
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/snacks',
    name: 'Snacks',
    url: 'sherwood.news/snacks',
    example: '/sherwood/snacks',
    categories: ['finance'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Full-text editions of the daily Sherwood Snacks markets and business newsletter (`sherwood.news/snacks`).',
    zh: {
        name: 'Snacks 早报',
        description: '获取 Sherwood News 旗下每日财经与商业早报 Sherwood Snacks 全文内容（`sherwood.news/snacks`）。',
    },
    radar: [
        {
            source: ['sherwood.news/snacks', 'sherwood.news/snacks/newsletters', 'sherwood.news/snacks/newsletters/*'],
            target: '/snacks',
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
