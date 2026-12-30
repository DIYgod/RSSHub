import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';
import { getRouteLimit } from '@/utils/route-limit';

import { columns, getArticles, getColumn } from './index';
import { getConferences } from './xwfbh';

export const route: Route = {
    path: '/',
    categories: ['government'],
    example: '/gov/spp',
    name: '栏目合集',
    maintainers: ['zhangsan-xyz'],
    handler,
    features: { requirePuppeteer: false, antiCrawler: true, supportRadar: true },
    radar: [{ source: ['www.spp.gov.cn/'] }],
    description: `汇总${Object.values(columns).join('、')}和新闻发布会的首页内容。相同链接只保留一条，标题取最先列出的栏目，合并栏目标签。不同锚点分别保留。默认取各栏目合并后最新的 30 篇文章，另附新闻发布会，可用 \`?limit=\` 调整。只需要单个栏目时，请使用对应的单栏目路由。`,
};

async function handler(ctx: Context) {
    const limit = getRouteLimit(ctx, 30);
    const lists = await pMap(Object.keys(columns), getColumn, { concurrency: 3 });
    const groups = Map.groupBy(
        lists.flatMap((list) => list.entries),
        (entry) => entry.link
    );
    const articles = await getArticles(
        ctx,
        groups
            .values()
            .toArray()
            .map(([first]) => first),
        limit
    );
    const conferences = await getConferences(limit);
    const item = [
        ...articles.map((article) => ({
            ...article,
            category: groups.get(article.link)!.map(({ code }) => columns[code as keyof typeof columns]),
        })),
        ...conferences.map((conference) => ({ ...conference, category: ['新闻发布会'] })),
    ];
    return { title: '最高人民检察院 - 栏目合集', link: 'https://www.spp.gov.cn/', item };
}
