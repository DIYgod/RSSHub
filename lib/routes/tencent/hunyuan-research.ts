import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/hunyuan-research';

interface Post {
    id: number;
    lang: string;
    title: string;
    desc?: string;
    descVisible: number;
    author: string;
    content: string;
    customUrl: string;
    displayPublishTime: number;
    publishedAt: number;
    coverImage?: string;
}

interface ListResponse {
    code: number;
    data: { totalNum: number; list: Post[] };
}

interface DetailResponse {
    code: number;
    data?: { detail?: Post };
}

const site = 'https://hunyuan.tencent.com';
const api = 'https://api.hunyuan.tencent.com/api/blog';

function fetchPost(id: number, language: string) {
    return cache.tryGet(`tencent:hunyuan:research:v1:${language}:${id}`, async () => {
        const response = await ofetch<DetailResponse>(`${api}/publicDetail`, {
            method: 'POST',
            responseType: 'json',
            headers: { 'accept-language': language },
            body: { id },
        });
        if (response.code !== 0) {
            throw new Error(`Hunyuan research article request failed: ${id}`);
        }
        const post = response.data?.detail;
        if (!post?.content || !post.title) {
            throw new Error(`Hunyuan research article is missing its title or content: ${id}`);
        }
        const link = `${site}/research/${encodeURIComponent(post.customUrl || String(post.id))}?langVersion=${language}`;
        const publishTime = post.displayPublishTime || post.publishedAt;
        return {
            title: post.title,
            link,
            author: post.author.replaceAll(';', ', '),
            pubDate: publishTime ? parseDate(publishTime * 1000) : undefined,
            image: post.coverImage,
            description: renderDescription(post.content, post.descVisible === 1 ? post.desc : undefined),
        };
    });
}

async function handler(ctx: Context) {
    const language = ctx.req.param('lang')?.startsWith('en') ? 'en' : 'zh';
    const response = await ofetch<ListResponse>(`${api}/publicList`, {
        method: 'POST',
        responseType: 'json',
        headers: { 'accept-language': language },
        body: { pageNum: 1, pageSize: 100, needFilter: false },
    });
    if (response.code !== 0) {
        throw new Error('Hunyuan research public list request failed');
    }
    const posts = new Map(response.data.list.map((post) => [post.id, post])).values().toArray();
    return {
        title: language === 'en' ? 'Tencent Hunyuan Research' : '腾讯混元研究',
        link: `${site}/research`,
        language: language === 'en' ? 'en' : 'zh-CN',
        item: await pMap(posts.slice(0, getRouteLimit(ctx, 20)), (post) => fetchPost(post.id, language), { concurrency: 4 }),
    } satisfies Data;
}

export const route: Route = {
    path: '/hunyuan/research/:lang?',
    name: 'Hunyuan Research',
    zh: {
        name: '混元研究',
        description: '获取模型发布与研究文章全文，保留正文中的公式、表格、图片和音视频。默认中文，传入 `en` 切换英文。默认最多返回 20 篇，可通过通用参数 `limit` 请求最多 100 篇。',
        parameters: { lang: '语言：`zh`（默认）或 `en`。' },
    },
    description:
        'Full articles on model releases and research, including formulas, tables, images, audio, and videos. Defaults to Chinese; use `en` for English. Returns up to 20 articles by default; use the common `limit` parameter for up to 100 articles.',
    url: 'hunyuan.tencent.com/research',
    example: '/tencent/hunyuan/research',
    parameters: { lang: 'Language: `zh` (default) or `en`.' },
    categories: ['programming'],
    maintainers: ['ljh12138164'],
    radar: [{ source: ['hunyuan.tencent.com/research', 'hunyuan.tencent.com/blog'], target: '/hunyuan/research' }],
    handler,
};
