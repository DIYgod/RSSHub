import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/parse-date';

import { resolveLimit } from './utils';

const defaultLimit = 10;
const concurrency = 2;
const listUrl = 'https://www.javdatabase.com/category/top-jav-movies/';

type ListEntry = {
    title: string;
    link: string;
    pubDate?: Date;
};

export const route: Route = {
    path: '/topmovie',
    name: 'topmovie',
    maintainers: ['DZDZzzZ'],
    example: '/javdatabase/topmovie',
    parameters: {},
    handler,
    categories: ['multimedia'],
    description: `Top JAV 电影榜单。

每个榜单都需要单独请求详情页，默认最多抓取 ${defaultLimit} 个，可用通用参数 \`?limit=\` 调整。`,
    radar: [
        {
            source: ['www.javdatabase.com/category/top-jav-movies/'],
            target: '/topmovie',
        },
    ],
    features: {
        nsfw: true,
    },
};

async function handler(ctx: Context): Promise<Data> {
    const limit = resolveLimit(ctx.req.query('limit'), defaultLimit);
    const response = await ofetch(listUrl);
    const $ = load(response);

    const entries: ListEntry[] = [];
    $('div.card-body').each((_, div) => {
        const $div = $(div);
        const a = $div.find('a.text-body.text-decoration-none');
        const h2 = a.find('h2');
        const href = a.attr('href');
        if (!h2.length || !href) {
            return;
        }

        const entry: ListEntry = {
            title: h2.text().trim(),
            link: new URL(href, listUrl).href,
        };

        // Updated posts render "published / modified" in the bookmark span, which parseDate rejects.
        const rawDate = $div.find('time').first().attr('datetime') || $div.find('span[rel="bookmark"]').text().split('/')[0].trim();
        if (rawDate) {
            const date = parseDate(rawDate);
            if (!Number.isNaN(date.getTime())) {
                entry.pubDate = date;
            }
        }

        entries.push(entry);
    });

    const items = await pMap(entries.slice(0, limit), parseRankList, { concurrency });

    return {
        title: 'JavDatabase - Top JAV Movies',
        link: listUrl,
        description: 'JavDatabase 中的 Top JAV 电影列表',
        item: items.filter((item): item is DataItem => item !== null),
    };
}

async function parseRankList(entry: ListEntry): Promise<DataItem | null> {
    try {
        return await cache.tryGet(entry.link, () => fetchRankList(entry));
    } catch {
        return null;
    }
}

async function fetchRankList(entry: ListEntry): Promise<DataItem> {
    const rankResp = await ofetch(entry.link);
    const rankSoup = load(rankResp);
    const rankDiv = rankSoup('div.list-group');

    rankDiv.find('div.me-md-4.text-center').each((_, rank) => {
        const $rank = rankSoup(rank);
        $rank.replaceWith(`第${$rank.text().trim()}位`);
    });

    rankDiv.find('img').each((_, img) => {
        const $img = rankSoup(img);
        const movieId = $img.attr('src')?.split('/').pop()?.split('.')[0]?.split('ps')[0] || '';
        $img.attr('src', `https://pics.dmm.co.jp/digital/video/${movieId}/${movieId}pl.jpg`);
    });

    const item: DataItem = {
        title: entry.title,
        description: rankDiv.html() || '',
        link: entry.link,
    };
    if (entry.pubDate) {
        item.pubDate = entry.pubDate;
    }

    return item;
}
