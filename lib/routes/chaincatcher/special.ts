import type { Context } from 'hono';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.chaincatcher.com';
const apiUrl = 'https://www.api.chaincatcher.com';
const imageUrl = 'https://public.chaincatcher.com';

type FeatureResponse = {
    result: number;
    message?: string;
    data: {
        id: number;
        name: string;
        des: string;
        bg?: string;
        articleNum?: number;
    };
};

type Article = {
    id: number;
    title: string;
    description?: string;
    digest?: string;
    releaseTime?: string;
    createTime?: string;
    thumb?: string;
    keywords?: string;
    tagNames?: string[];
};

type ArticleListResponse = {
    result: number;
    message?: string;
    data: {
        items: Article[];
        total: number;
    };
};

export const route: Route = {
    path: '/special/:id',
    categories: ['new-media'],
    example: '/chaincatcher/special/93',
    parameters: {
        id: '专题 ID，即专题页 URL `https://www.chaincatcher.com/special/:id` 中的数字',
    },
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
            source: ['chaincatcher.com/special/:id'],
            target: '/special/:id',
        },
    ],
    name: '专题',
    maintainers: ['ishowman'],
    handler,
    url: 'chaincatcher.com/special/:id',
};

async function handler(ctx: Context): Promise<Data> {
    const id = ctx.req.param('id');
    const limit = getRouteLimit(ctx, 20);

    const [featureResponse, articleResponse] = await Promise.all([
        ofetch<FeatureResponse>(`${apiUrl}/pc/feature/get`, {
            method: 'POST',
            body: { id },
            responseType: 'json',
        }),
        ofetch<ArticleListResponse>(`${apiUrl}/pc/content/page/search`, {
            method: 'POST',
            body: {
                featureId: id,
                pageNumber: 1,
                pageSize: limit,
                tagName: '',
            },
            responseType: 'json',
        }),
    ]);

    if (!featureResponse.result) {
        throw new Error(`ChainCatcher API: ${featureResponse.message ?? 'feature not found'}`);
    }
    if (!articleResponse.result) {
        throw new Error(`ChainCatcher API: ${articleResponse.message ?? 'article list not found'}`);
    }

    const feature = featureResponse.data;
    const items = articleResponse.data.items.map((item): DataItem => {
        const description = item.description || item.digest;
        return {
            title: item.title,
            link: `${rootUrl}/article/${item.id}`,
            description,
            pubDate: parseDate(item.releaseTime || item.createTime || '', 8),
            image: item.thumb ? `${imageUrl}${item.thumb}` : undefined,
            category: item.tagNames?.length ? item.tagNames : item.keywords?.split(','),
        };
    });

    return {
        title: `${feature.name} | 专题 - ChainCatcher`,
        description: feature.des,
        image: feature.bg ? `${rootUrl}${feature.bg}` : `${rootUrl}/logo.png`,
        link: `${rootUrl}/special/${id}`,
        item: items,
    };
}
