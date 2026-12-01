import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { namespace } from './namespace';

const baseUrl = 'https://www.hdmuseum.cn';
const apiBaseUrl = 'https://api.hdmuseum.cn';

const typeMap = {
    notice: { code: '00101', name: '场馆公告' },
    dynamic: { code: '00102', name: '馆内动态' },
    finance: { code: '00103', name: '预决算公开' },
} as const;

type NewsType = keyof typeof typeMap;

interface NewsRecord {
    id: number;
    title: string;
    link?: string;
    createdAt: string;
}

interface NewsListResponse {
    code: number;
    data?: {
        records?: NewsRecord[];
    };
}

// const resolveItemLink = (item: NewsRecord, type: NewsType): string => new URL(item.link || `/about/news/${type}/content/${item.id}`, baseUrl).href;

export const route: Route = {
    path: '/news/:type',
    categories: ['travel'],
    example: '/hdmuseum/news/notice',
    parameters: {
        type: 'News type, supported values: `notice` (场馆公告), `dynamic` (馆内动态), `finance` (预决算公开).',
    },
    name: 'News',
    maintainers: ['magazian'],
    radar: [
        {
            source: ['www.hdmuseum.cn/about/news/:type'],
            target: '/news/:type',
        },
    ],
    handler: async (ctx) => {
        const typeParam = ctx.req.param('type');
        if (!typeParam || !Object.hasOwn(typeMap, typeParam)) {
            throw new InvalidParameterError(`Invalid news type: ${typeParam}. Supported types: ${Object.keys(typeMap).join(', ')}`);
        }

        const type = typeParam as NewsType;
        const typeInfo = typeMap[type];
        const museumName = namespace.zh?.name || namespace.name;

        const response = await ofetch<NewsListResponse>(`${apiBaseUrl}/api/v1/website/news/list`, {
            query: {
                page: 1,
                pageSize: 10,
                categoryCode: typeInfo.code,
            },
        });

        const items = (response.data?.records ?? []).map((item) => ({
            title: item.title,
            link: new URL(item.link || `/about/news/${type}/content/${item.id}`, baseUrl).href,
            pubDate: parseDate(item.createdAt, 8),
        }));

        return {
            title: `${museumName} - ${typeInfo.name}`,
            link: `${baseUrl}/about/news/${type}`,
            language: 'zh-CN',
            item: items,
        };
    },
};
