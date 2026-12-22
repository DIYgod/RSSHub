import { load } from 'cheerio';
import pMap from 'p-map';

import { config } from '@/config';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { md5 } from '@/utils/hash';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { parseArticle } from './utils';
import { getFulltext } from './utils-fulltext';

export const route: Route = {
    path: '/weekly',
    categories: ['traditional-media'],
    example: '/caixin/weekly',
    radar: [
        {
            source: ['weekly.caixin.com/', 'weekly.caixin.com/*'],
        },
    ],
    name: '财新周刊',
    maintainers: ['TonyRL'],
    handler,
    url: 'weekly.caixin.com/',
    description: '默认仅输出每期周刊的目录。在 url 传入 `fulltext=true` 可额外输出周刊内的各篇文章；订阅用户可根据文档设置环境变量 `CAIXIN_COOKIE` 以解锁全文，否则仅包含文章的公开部分。',
};

async function handler(ctx) {
    const link = 'https://weekly.caixin.com';

    const { data: response } = await got(link);
    const $ = load(response);

    const list = [
        ...$('.mi')
            .toArray()
            .map((item) => ({
                link: $(item).find('a').attr('href')?.replace('http:', 'https:'),
            })),
        ...$('.xsjCon a')
            .toArray()
            .map((item) => ({
                link: $(item).attr('href'),
            })),
    ].slice(0, getRouteLimit(ctx, 10));

    const items = await Promise.all(
        list.map((item) =>
            cache.tryGet<DataItem>(item.link!, async () => {
                const { data } = await got(item.link);
                const $ = load(data);

                const title = $('head title')
                    .text()
                    .replace(/_财新周刊频道_财新网$/, '')
                    .trim();
                const pubDate = parseDate(
                    $('.source')
                        .text()
                        .match(/出版日期：(\d{4}-\d{2}-\d{2})/)![1]
                );

                $('.subscribe').remove();

                const report = $('.report');
                report.find('.title, .source, .date').remove();

                const description = $('.cover').html()! + report.html()! + $('.magIntro2').html();

                return { title, pubDate, description, link: item.link };
            })
        )
    );

    const articles = ctx.req.query('fulltext') === 'true' ? await getArticles(items) : [];

    return {
        title: $('head title')
            .text()
            .replace(/_财新周刊频道_财新网$/, '')
            .trim(),
        link,
        item: [...items, ...articles],
    };
}

function getArticles(issues: DataItem[]): Promise<DataItem[]> {
    const articles = new Map<string, DataItem>();
    for (const issue of issues) {
        const $ = load(issue.description ?? '');

        // The cover story link has no article-data-id attribute
        for (const el of $('.magazine-container dt a, a[article-data-id]').toArray()) {
            const link = $(el).attr('href')?.replace('http:', 'https:');
            if (link && !articles.has(link)) {
                articles.set(link, { title: $(el).text().trim(), link, pubDate: issue.pubDate });
            }
        }
    }

    const cookieHash = md5(config.caixin.cookie || '');

    return pMap(
        articles.values(),
        async (article) => {
            const link = article.link!;
            const description = await cache.tryGet(`caixin:weekly:${cookieHash}:${link}`, async () => (await getFulltext(link)) || (await parseArticle({ link })).description, 7 * 24 * 3600);

            return { ...article, description };
        },
        { concurrency: 5 }
    );
}
