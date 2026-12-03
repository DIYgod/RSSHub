import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { collectMovies, parseMovieDetail, resolveLimit } from './utils';

const defaultLimit = 10;
const concurrency = 2;
const excludedKeywords = ['Male Daughter', 'Shemale', 'Trans', 'Trap', 'Futanari', 'Ladyboy'];

export const route: Route = {
    path: '/genre/:genre',
    name: 'genre',
    maintainers: ['DZDZzzZ'],
    example: '/javdatabase/genre/creampie',
    parameters: { genre: '电影类型，例如 creampie' },
    handler,
    categories: ['multimedia'],
    description: `按类型获取影片列表，自动跳过含 ${excludedKeywords.join(' / ')} 关键词的题材。

每部影片都需要单独请求详情页，默认最多抓取 ${defaultLimit} 部，可用通用参数 \`?limit=\` 调整。`,
    radar: [
        {
            source: ['www.javdatabase.com/genres/:genre/', 'www.javdatabase.com/genres/:genre/*'],
            target: '/genre/:genre',
        },
    ],
    features: {
        nsfw: true,
    },
};

async function handler(ctx: Context): Promise<Data> {
    const genre = ctx.req.param('genre');
    const limit = resolveLimit(ctx.req.query('limit'), defaultLimit);
    const url = `https://www.javdatabase.com/genres/${genre}/`;

    const response = await ofetch(url);
    const $ = load(response);
    const movies = collectMovies($);

    const items = await pMap(movies.slice(0, limit), (movie) => parseMovieDetail(movie), { concurrency });

    return {
        title: `JavDatabase - ${genre} 影片`,
        link: url,
        description: `JavDatabase 中的 ${genre} 类型影片`,
        item: items.filter((item): item is DataItem => item !== null && excludedKeywords.every((keyword) => !item.description?.includes(keyword))),
    };
}
