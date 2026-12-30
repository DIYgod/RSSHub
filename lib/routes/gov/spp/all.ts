import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';

import { columns, getArticles, getColumn } from './index';
import { getConferences } from './xwfbh';

export const route: Route = {
    path: '/',
    categories: ['government'],
    example: '/gov/spp',
    name: '栏目合集',
    maintainers: ['zhangsan-xyz'],
    handler,
    features: { requirePuppeteer: false, supportRadar: true },
    radar: [{ source: ['www.spp.gov.cn/'] }],
    description: `汇总${Object.values(columns).join('、')}和新闻发布会的首页内容。相同链接只保留一条，标题取最先列出的栏目，合并栏目标签。不同锚点分别保留。可用 \`?filter_category=典型案例\` 筛选栏目，或用 \`?limit=30\` 只取最新 30 条。`,
};

async function handler(ctx: Context) {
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
            .map(([first]) => first)
    );
    const conferences = await getConferences();
    const item = [
        ...articles.map((article) => ({
            ...article,
            category: groups.get(article.link)!.map(({ code }) => columns[code as keyof typeof columns]),
        })),
        ...conferences.map((conference) => ({ ...conference, category: ['新闻发布会'] })),
    ];
    return { title: '最高人民检察院 - 栏目合集', link: 'https://www.spp.gov.cn/', item };
}
