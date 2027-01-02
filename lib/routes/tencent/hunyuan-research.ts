import type { Context } from 'hono';

import type { Data, Route } from '@/types';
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
    coverImage?: string;
}

interface ListResponse {
    data: { totalNum: number; list: Post[] };
}

const site = 'https://hunyuan.tencent.com';

async function handler(ctx: Context) {
    const language = ctx.req.param('lang')?.startsWith('en') ? 'en' : 'zh';
    const response = await ofetch<ListResponse>('https://api.hunyuan.tencent.com/api/blog/publicList', {
        method: 'POST',
        responseType: 'json',
        headers: { 'accept-language': language },
        body: { pageNum: 1, pageSize: 100, needFilter: false },
    });
    return {
        title: language === 'en' ? 'Tencent Hunyuan Research' : '腾讯混元研究',
        link: `${site}/research`,
        language: language === 'en' ? 'en' : 'zh-CN',
        item: response.data.list.slice(0, getRouteLimit(ctx, 20)).map((post) => ({
            title: post.title,
            link: `${site}/research/${post.customUrl || post.id}?langVersion=${language}`,
            author: post.author.replaceAll(';', ', '),
            pubDate: parseDate(post.displayPublishTime * 1000),
            image: post.coverImage,
            description: renderDescription(post.content, post.descVisible === 1 ? post.desc : undefined),
        })),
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
