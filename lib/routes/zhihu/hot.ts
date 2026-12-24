import pMap from 'p-map';

import { config } from '@/config';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import { sha256 } from '@/utils/hash';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { HotAnswerEntry } from './templates/hot';
import { renderHotDescription } from './templates/hot';
import { processImage, withZhihuClient } from './utils';

interface ZhihuHotTarget {
    id?: number | string;
    title?: string;
    url?: string;
    type?: string;
    created?: number;
    author?: {
        name?: string;
    };
    excerpt?: string;
}

interface ZhihuHotChild {
    thumbnail?: string;
}

interface ZhihuHotEntry {
    target?: ZhihuHotTarget;
    children?: ZhihuHotChild[];
}

interface ZhihuHotResponse {
    data?: ZhihuHotEntry[];
}

interface ZhihuAnswerRaw {
    id?: number | string;
    url?: string;
    is_normal?: boolean;
    content?: string;
    excerpt?: string;
    voteup_count?: number;
    author?: {
        name?: string;
    };
}

interface ZhihuAnswerResponse {
    data?: ZhihuAnswerRaw[];
}

const fetchTopAnswers = async (questionId: string, cookie: string): Promise<HotAnswerEntry[]> => {
    const failureKey = `zhihu:hot:answers:${questionId}:failed:${sha256(cookie)}`;
    if (await cache.get(failureKey, false)) {
        return [];
    }
    try {
        const cached = await cache.tryGet<HotAnswerEntry[]>(
            `zhihu:hot:answers:${questionId}`,
            async () => {
                const apiPath = `/api/v4/questions/${questionId}/answers?${new URLSearchParams({
                    include: 'data[*].is_normal,content,excerpt,voteup_count,author.name',
                    limit: '3',
                    offset: '0',
                    sort_by: 'default',
                    platform: 'desktop',
                })}`;
                const response = await withZhihuClient(`https://www.zhihu.com/question/${questionId}`, (client) => client.get<ZhihuAnswerResponse>(apiPath));
                const answers = (response.data ?? []).flatMap((answer) => {
                    const id = answer.url?.match(/\/answers\/(\d+)/)?.[1] || (answer.id === undefined ? '' : String(answer.id));
                    const body = answer.content?.trim() ? { contentHtml: processImage(answer.content) } : answer.excerpt?.trim() ? { excerptText: answer.excerpt } : undefined;
                    if (answer.is_normal === false || !id || !body) {
                        return [];
                    }
                    return {
                        id,
                        author: answer.author?.name || '知乎用户',
                        voteupCount: typeof answer.voteup_count === 'number' && answer.voteup_count > 0 ? answer.voteup_count : 0,
                        link: `https://www.zhihu.com/question/${questionId}/answer/${id}`,
                        ...body,
                    };
                });
                if (answers.length === 0) {
                    throw new Error('No readable answers returned');
                }
                return answers;
            },
            config.cache.contentExpire,
            false
        );
        return cached ?? [];
    } catch {
        await cache.set(failureKey, '1', 5 * 60);
        return [];
    }
};

export const route: Route = {
    path: '/hot/:category?',
    categories: ['social-media'],
    example: '/zhihu/hot',
    view: ViewType.Articles,
    features: {
        requireConfig: [
            {
                name: 'ZHIHU_COOKIES',
                description: 'A complete `d_c0` and `__zse_ck` cookie pair enables signed requests for the top 3 answers. Otherwise only question excerpts are returned.',
                optional: true,
            },
        ],
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '热榜',
    maintainers: ['nczitzk', 'pseudoyu', 'DIYgod'],
    description: '`ZHIHU_COOKIES` 同时包含 `d_c0` 和 `__zse_ck` 时，通过签名请求获取每题前 3 条默认排序的回答，不要求 `z_c0`，无需浏览器。未配置完整 Cookie 或回答请求失败时保留问题摘要。',
    handler,
};

async function handler(ctx): Promise<Data | null> {
    const category = ctx.req.param('category');
    if (category) {
        ctx.set('redirect', '/zhihu/hot');
        return null;
    }

    const cookie = config.zhihu.cookies;
    const canFetchAnswers = ['d_c0', '__zse_ck'].every((key) =>
        cookie?.split(';').some((part) => {
            const trimmed = part.trim();
            return trimmed.startsWith(`${key}=`) && trimmed.length > key.length + 1;
        })
    );

    const response = await ofetch<ZhihuHotResponse>('https://api.zhihu.com/topstory/hot-lists/total?limit=10&reverse_order=0', {
        headers: cookie ? { Cookie: cookie } : undefined,
    });

    const items = await pMap(
        response.data!.slice(0, getRouteLimit(ctx, 30)),
        async (entry): Promise<DataItem> => {
            const target = entry.target!;
            const questionId = target.url!.match(/\/questions\/(\d+)/)![1];
            const answers = canFetchAnswers ? await fetchTopAnswers(questionId, cookie!) : [];
            return {
                link: `https://www.zhihu.com/question/${questionId}`,
                title: target.title!,
                description: renderHotDescription({ excerpt: target.excerpt!, answers }),
                author: target.author?.name,
                pubDate: parseDate(target.created! * 1000),
                image: entry.children?.[0]?.thumbnail || undefined,
            };
        },
        { concurrency: 5 }
    );

    return {
        title: '知乎热榜',
        link: 'https://www.zhihu.com/hot',
        item: items,
    };
}
