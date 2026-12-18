import type { Context } from 'hono';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import { md5 } from '@/utils/hash';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

interface User {
    follow_type: number;
    investment_style_id: null | string;
    user_id: string;
    nickname: string;
    follow_status: number;
    faction_id: string;
    avatar: string;
    medal_count: number;
    style_str: null | string;
}

interface Stock {
    stock_id: string;
    name: string;
    code: string;
}

interface ResultItem {
    article_id: string;
    is_top: number;
    user_id: string;
    is_like: number;
    categoryIdSet: string[];
    source_id: null | string;
    title: string;
    subtitle: string;
    image: null | string;
    cover: null | string;
    url: null | string;
    type: number;
    read_limit: null | number;
    comment_count: number;
    collect_count: number;
    like_count: number;
    step_count: number;
    forward_count: number;
    integral: number;
    is_user_top: number;
    read_integral: number;
    read_limit_time: null | string;
    fans_limit: number;
    copy_limit: number;
    old_type: number;
    hide: number;
    create_time: string;
    is_make_word_cloud: number;
    sync_time: string;
    is_flatter: number;
    feature_img: null | string;
    interest_disclosure: number;
    new_interaction_time: string;
    sensitive_words: null | string;
    content: string;
    user: User;
    stock_list: Stock[];
}

interface CommunityData {
    pageNo: number;
    pageSize: number;
    orderBy: null | string;
    order: null | string;
    autoCount: boolean;
    params: string;
    result: ResultItem[];
    totalCount: number;
    first: number;
    totalPages: number;
    hasNext: boolean;
    nextPage: number;
    hasPre: boolean;
    prePage: number;
}

interface Community {
    msg: string;
    data: CommunityData;
    errCode: string;
    serverTime: number;
}

interface ArticleDetail {
    errCode: string;
    msg: string;
    data?: {
        content?: string;
    };
}

interface RenderData {
    cover?: string | null;
    content: string;
    isHtml?: boolean;
}

const getAuthHeaders = () => {
    const time = String(Temporal.Now.instant().epochMilliseconds);
    return {
        platform: '3',
        timestamp: time,
        token: md5(`Uu0KfOB8iUP69d3c:${time}`),
    };
};

const render = (data: RenderData) =>
    renderToString(
        <>
            {data.cover ? (
                <>
                    <img src={data.cover} />
                    <br />
                </>
            ) : null}
            {data.isHtml ? <>{raw(data.content)}</> : data.content}
        </>
    );

export const route: Route = {
    path: '/community',
    categories: ['finance'],
    view: ViewType.Articles,
    example: '/jiuyangongshe/community',
    maintainers: ['TonyRL'],
    name: '社群',
    handler,
    radar: [
        {
            source: ['www.jiuyangongshe.com'],
        },
    ],
};

async function handler(ctx: Context): Promise<Data> {
    const link = 'https://www.jiuyangongshe.com';

    const response = await ofetch<Community>('https://app.jiuyangongshe.com/jystock-app/api/v2/article/community', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: {
            category_id: '',
            limit: getRouteLimit(ctx, 30),
            order: 0,
            start: 1,
            type: 0,
            back_garden: 0,
        },
    });

    const items = await pMap(
        response.data.result,
        async (item) => {
            const articleLink = `${link}/a/${item.article_id}`;
            let content = item.content;
            let isHtml = false;

            try {
                const detailContent = await cache.tryGet(`jiuyangongshe:detail:${item.article_id}`, async () => {
                    const detail = await ofetch<ArticleDetail>('https://app.jiuyangongshe.com/jystock-app/api/v2/article/detail', {
                        method: 'POST',
                        headers: getAuthHeaders(),
                        body: {
                            article_id: item.article_id,
                        },
                    });
                    if (detail.errCode !== '0' || !detail.data?.content) {
                        throw new Error(`Failed to fetch detail for ${item.article_id}: ${detail.errCode}`);
                    }
                    return detail.data.content;
                });
                if (detailContent) {
                    content = detailContent;
                    isHtml = true;
                }
            } catch {
                // Fall back to the summary content without caching transient detail failures.
            }

            return {
                title: item.title,
                description: render({ cover: item.cover, content, isHtml }),
                link: articleLink,
                pubDate: parseDate(item.create_time, 'YYYY-MM-DD HH:mm:ss', 8),
                author: item.user.nickname,
                category: item.stock_list.map((stock) => stock.name),
            };
        },
        { concurrency: 5 }
    );

    return {
        title: '社群 - 韭研公社-研究共享，茁壮成长（原韭菜公社）',
        link,
        language: 'zh-CN',
        item: items,
    };
}
