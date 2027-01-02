import { load } from 'cheerio';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { namespace } from './namespace';

const baseUrl = 'https://www.hdmuseum.cn';
const apiBaseUrl = 'https://api.hdmuseum.cn';

const typeMap = {
    permanent: { code: '00201', name: '常设展览' },
    temporary: { code: '00202', name: '临时展览' },
    review: { code: '02003', name: '特色展览' },
    online: { code: '02004', name: '网上展厅' },
} as const;

type ExhibitionType = keyof typeof typeMap;

interface NewsRecord {
    id: number;
    title: string;
    descript?: string;
    cover: string;
    link?: string;
    createdAt: string;
    f1Position?: string | null;
    f2StartTime?: string | null;
    f2EndTime?: string | null;
    content: string;
}

interface NewsListResponse {
    code: number;
    data?: {
        records?: NewsRecord[];
    };
}

const formatDateString = (value?: string | null): string | undefined => /^(\d{4}-\d{2}-\d{2})/.exec(value ?? '')?.[1];

const extractLocationFromHtml = (html: string, selector?: string): string => {
    const $ = load(html);
    const root = selector ? $(selector) : $.root();
    root.find('br').replaceWith('\n');
    root.find('p, div, section, li, tr, h1, h2, h3, h4').after('\n');

    return /^[^\S\n]*地[^\S\n]*址[\s:：]*([^\s:：][^\n]*)/m.exec(root.text())?.[1] ?? '';
};

export const route: Route = {
    path: '/exhibition/:type',
    categories: ['travel'],
    example: '/hdmuseum/exhibition/temporary',
    parameters: {
        type: 'Exhibition type, supported values: `permanent` (常设展览), `temporary` (临时展览), `review` (特色展览), `online` (网上展厅).',
    },
    name: 'Exhibition',
    maintainers: ['magazian'],
    radar: [
        {
            source: ['www.hdmuseum.cn/exhibition/:type'],
            target: '/exhibition/:type',
        },
    ],
    handler: async (ctx) => {
        const type = ctx.req.param('type') as ExhibitionType;
        if (!Object.hasOwn(typeMap, type)) {
            throw new InvalidParameterError(`Invalid exhibition type: ${type}. Supported types: ${Object.keys(typeMap).join(', ')}`);
        }

        const typeInfo = typeMap[type];
        const museumName = namespace.zh?.name || namespace.name;

        const response = await ofetch<NewsListResponse>(`${apiBaseUrl}/api/v1/website/news/list`, {
            query: {
                page: 1,
                pageSize: 10,
                categoryCode: typeInfo.code,
            },
        });

        const items = await pMap(
            response.data?.records ?? [],
            async (item) => {
                const itemLink = new URL(item.link || `/exhibition/${type}/content/${item.id}`, baseUrl).href;
                const startDate = formatDateString(item.f2StartTime);
                const endDate = formatDateString(item.f2EndTime);
                const imgUrl = `${apiBaseUrl}/api/v1/common/file/preview?id=${encodeURIComponent(item.cover)}`;

                let location = item.f1Position;
                if (type === 'temporary' && !location) {
                    location = await cache.tryGet<string>(itemLink, async () => {
                        if (itemLink.startsWith('https://mp.weixin.qq.com/')) {
                            return extractLocationFromHtml(await ofetch<string>(itemLink), '#js_content');
                        }
                        const detail = await ofetch<{ data: NewsRecord }>(`${apiBaseUrl}/api/v1/website/news/detail`, {
                            query: { id: item.id },
                        });
                        return extractLocationFromHtml(detail.data.content);
                    });
                }

                const description = renderToString(
                    <div>
                        <img src={imgUrl} />
                        <br />
                        <p>
                            <b>地点：</b>
                            {location || '参考详情'}
                        </p>
                        <p>
                            <b>开展：</b>
                            {startDate || '未定/常设'}
                        </p>
                        <p>
                            <b>闭展：</b>
                            {endDate || '未定/常设'}
                        </p>
                        {item.descript && <p>{item.descript}</p>}
                    </div>
                );

                return {
                    title: item.title,
                    link: itemLink,
                    pubDate: parseDate(item.createdAt, 8),
                    description,
                    _extra: {
                        museumName,
                        location,
                        startDate,
                        endDate,
                    },
                };
            },
            { concurrency: 5 }
        );

        return {
            title: `${museumName} - ${typeInfo.name}`,
            link: `${baseUrl}/exhibition/${type}`,
            language: 'zh-CN',
            item: items,
        };
    },
};
