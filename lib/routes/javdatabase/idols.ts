import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { collectMovies, parseMovieDetail, resolveLimit } from './utils';

const defaultLimit = 10;
const concurrency = 2;

export const route: Route = {
    path: '/idols/:idol/:genre?/:studio?',
    name: 'idols',
    maintainers: ['DZDZzzZ'],
    example: '/javdatabase/idols/erika-ozaki',
    parameters: {
        idol: '演员罗马音名，名在前姓在后，例如 erika-ozaki',
        genre: '可选，类型过滤，例如 big-tits',
        studio: '可选，片商过滤，例如 s1-no-1-style',
    },
    handler,
    categories: ['multimedia'],
    description: `演员影片列表，可选按类型和片商过滤，过滤值取自源站 URL 中的 \`_genre\` / \`_studio\`。

例如筛选 \`big tits\` 类型 + \`s1 no.1 style\` 片商：\`/javdatabase/idols/yuka-murakami/big-tits/s1-no-1-style\`

每部影片都需要单独请求详情页，默认最多抓取 ${defaultLimit} 部，可用通用参数 \`?limit=\` 调整。`,
    radar: [
        {
            source: ['www.javdatabase.com/idols/:idol/', 'www.javdatabase.com/idols/:idol/*'],
            target: '/idols/:idol',
        },
    ],
    features: {
        nsfw: true,
    },
};

async function handler(ctx: Context): Promise<Data> {
    const idol = ctx.req.param('idol');
    const genre = ctx.req.param('genre');
    const studio = ctx.req.param('studio');
    const limit = resolveLimit(ctx.req.query('limit'), defaultLimit);

    const params = new URLSearchParams();
    if (genre) {
        params.append('_genre', genre);
    }
    if (studio) {
        params.append('_studio', studio);
    }
    const queryString = params.toString();
    const url = `https://www.javdatabase.com/idols/${idol}/${queryString ? `?${queryString}` : ''}`;

    const response = await ofetch(url);
    const $ = load(response);
    const movies = collectMovies($);

    const items = await pMap(movies.slice(0, limit), (movie) => parseMovieDetail(movie), { concurrency });

    return {
        title: `JavDatabase - ${idol} 女优影片`,
        link: url,
        description: `JavDatabase 中演员 ${idol} 女优影片`,
        item: items.filter((item): item is DataItem => item !== null),
    };
}
