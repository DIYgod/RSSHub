import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate, parseRelativeDate } from '@/utils/time';

const host = 'https://guangdiu.com';
const detailConcurrency = 3;

async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = [];

    const runBatch = async (index: number): Promise<void> => {
        const batch = items.slice(index, index + limit);
        results.push(...(await Promise.all(batch.map((item) => mapper(item)))));
        const next = index + limit;
        if (next < items.length) {
            await runBatch(next);
        }
    };

    await runBatch(0);
    return results;
}

function parsePublishTime(text: string) {
    const value = text.trim();
    return parseRelativeDate(value) ?? parseDate(value, 'MM-DD HH:mm', 8) ?? parseDate(value, 'YYYY-MM-DD HH:mm', 8);
}

export const route: Route = {
    path: '/search/:query?',
    categories: ['shopping'],
    example: '/guangdiu/search/q=百度网盘',
    parameters: { query: '链接参数，对应网址问号后的内容' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '关键字搜索',
    maintainers: ['Huzhixin00'],
    handler,
};

async function handler(ctx) {
    const query = ctx.req.param('query') ?? '';
    const url = `${host}/${query ? `search.php?${query}` : ''}`;
    const response = await got(url);
    const $ = load(response.data);
    const list = $('#mainleft > div.zkcontent > div.gooditem')
        .toArray()
        .map((item): DataItem => ({
            title: $(item).find('a.goodname').text(),
            link: `${host}/m/mdetail.php?id=${new URL($(item).find('a.goodname').attr('href')!, host).searchParams.get('id')!}`,
        }));

    const items = await mapWithConcurrency(list, detailConcurrency, async (item) => {
        const article = await cache.tryGet(`guangdiu:search:article:${item.link}`, async () => {
            const id = new URL(item.link!).searchParams.get('id');
            if (!id) {
                throw new Error(`逛丢详情链接缺少 id, url=${item.link}`);
            }

            const detailUrl = `${host}/m/loadsingle.php?id=${id}`;
            const detailResponse = await got(detailUrl);
            const $ = load(detailResponse.data);

            if ($('.verify-wrap').length > 0 || $('.verify-title').length > 0 || detailResponse.data.includes('请完成安全验证')) {
                throw new Error(`逛丢详情触发安全验证, id=${id}, url=${detailUrl}; 请稍后重试或检查出口 IP`);
            }

            const abstract = $('.remoteabstract').html();
            if (!abstract) {
                throw new Error(`逛丢详情正文缺失, id=${id}, url=${detailUrl}; .remoteabstract 未命中`);
            }

            const description = abstract + ($('.buyframe').html() ?? '');
            const pubDate = parsePublishTime($('.info').first().text());

            return { description, pubDate };
        });
        return { ...item, ...article };
    });

    const keyword = new URLSearchParams(query).get('q');

    return {
        title: keyword ? `逛丢 - ${keyword}` : '逛丢',
        link: url,
        item: items,
    };
}
