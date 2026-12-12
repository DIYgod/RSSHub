import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/feeds',
    categories: ['blog'],
    example: '/foreverblog/feeds',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.foreverblog.cn/feeds.html'],
        },
    ],
    name: '最新文章',
    maintainers: ['7Wate', 'a180285'],
    handler,
    url: 'www.foreverblog.cn/feeds.html',
};

async function handler() {
    const currentUrl = 'https://www.foreverblog.cn/feeds.html';

    const response = await ofetch(currentUrl, {
        headers: {
            accept: 'application/json',
        },
    });

    const items = response.data.map((item) => ({
        title: item.title,
        link: item.url,
        description: item.excerpt,
        author: item.blog_name,
        pubDate: parseDate(item.published_at),
        category: item.category_labels,
        image: item.thumbnail,
    }));

    return {
        title: '最新文章 | 十年之约',
        description: '按发布时间查看十年之约成员博客的最新文章。',
        image: 'https://www.foreverblog.cn/assets/images/site-v10/share-mark.jpg',
        link: currentUrl,
        item: items,
    };
}
