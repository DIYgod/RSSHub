import type { Route } from '@/types';
import { ViewType } from '@/types';
import { getPlaywrightPage } from '@/utils/playwright';

const host = 'https://www.xiaohongshu.com';

export const route: Route = {
    path: '/search/:keyword',
    name: '关键词搜索',
    categories: ['social-media'],
    view: ViewType.Articles,
    maintainers: ['lotosbin', 'howerhe', 'rien7', 'dddaniel1', 'pseudoyu'],
    example: '/xiaohongshu/search/徒步',
    features: {
        antiCrawler: true,
        requirePuppeteer: true,
        requireConfig: [
            {
                name: 'XIAOHONGSHU_COOKIE',
                optional: true,
                description: '小红书 cookie 值，可在浏览器开发者工具的网络请求中获取。',
            },
        ],
    },
    parameters: { keyword: '搜索关键词' },
    radar: [
        {
            source: ['xiaohongshu.com/search_result?keyword=:keyword'],
            target: '/search/:keyword',
        },
    ],
    handler,
};

async function handler(ctx) {
    const keyword = ctx.req.param('keyword');
    const url = `${host}/search_result?keyword=${encodeURIComponent(keyword)}`;
    const { page, destroy } = await getPlaywrightPage(url, {
        onBeforeLoad: async (page) => {
            await page.route('**/*', (route) => {
                const request = route.request();
                return ['document', 'script', 'xhr', 'fetch', 'other'].includes(request.resourceType()) ? route.continue() : route.abort();
            });
        },
    });

    try {
        await page.waitForSelector('a[href*="/explore/"]', { timeout: 10000 });
        const entries = await page.$$eval('a[href*="/explore/"]', (anchors) => {
            const seen = new Set<string>();
            return anchors.flatMap((anchor) => {
                const href = (anchor as HTMLAnchorElement).href;
                if (!href || seen.has(href)) {
                    return [];
                }
                seen.add(href);
                const card = anchor.closest('section, article, div');
                const title = (card?.querySelector('span, h3, h4')?.textContent || anchor.textContent || '').trim();
                const image = card?.querySelector('img')?.getAttribute('src') || '';
                return { href, title, image };
            });
        });

        return {
            title: `小红书搜索：${keyword}`,
            link: url,
            item: entries
                .filter((entry) => entry.title)
                .map((entry) => ({
                    title: entry.title,
                    link: entry.href,
                    guid: entry.href,
                    ...(entry.image && { description: `<img src="${entry.image}">` }),
                })),
        };
    } finally {
        await destroy();
    }
}
