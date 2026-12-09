import type { Route } from '@/types';

import { withZhihuClient } from '../utils';
import { generateDataWithDetails } from './utils';

export const route: Route = {
    path: '/people/pins/:id',
    categories: ['social-media'],
    example: '/zhihu/people/pins/kan-dan-45',
    parameters: { id: '作者 id，可在用户主页 URL 中找到' },
    features: {
        requireConfig: [
            {
                name: 'ZHIHU_COOKIES',
                description: 'A complete d_c0 and __zse_ck cookie pair skips session initialization. Otherwise a Playwright browser session is required.',
                optional: true,
            },
        ],
        requirePuppeteer: true,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.zhihu.com/people/:id/pins'],
        },
    ],
    name: '用户想法',
    maintainers: ['xyqfer'],
    handler,
};

function handler(ctx) {
    const id = ctx.req.param('id');

    return withZhihuClient(`https://www.zhihu.com/people/${id}/pins`, async (client) => {
        const response = await client.get<{ data: any[] }>(`/api/v4/pins/${id}/moments?limit=10&offset=0`);
        const data = response.data;

        return {
            title: `${data.length ? data[0].target.author.name : id}的知乎想法`,
            link: `https://www.zhihu.com/people/${id}/pins`,
            item: await generateDataWithDetails(data, client),
            allowEmpty: data.length === 0,
        };
    });
}
