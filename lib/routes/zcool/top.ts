import pMap from 'p-map';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import got from '@/utils/got';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { getDetail } from './utils';

const baseUrl = 'https://www.zcool.com.cn';

export const route: Route = {
    path: '/top/:type',
    categories: ['design'],
    view: ViewType.Pictures,
    example: '/zcool/top/design',
    parameters: {
        type: {
            description: '推荐类型',
            options: [
                { value: 'design', label: '作品榜单' },
                { value: 'article', label: '文章榜单' },
            ],
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '作品总榜单',
    maintainers: ['yuuow'],
    handler,
};

async function handler(ctx) {
    const type = ctx.req.param('type');
    const { data: response } = await got(`${baseUrl}/p1/ranking/list`, {
        searchParams: {
            p: 1,
            ps: getRouteLimit(ctx, 20),
            type: type === 'design' ? 3 : 8,
        },
    });
    const items = await pMap(
        response.datas,
        async (item: any) => ({
            title: item.rankingTitle,
            author: item.member.name,
            category: [item.productCategoryStr, item.productSubCateStr, ...item.tags],
            link: item.pageUrl,
            pubDate: item.rankingPublishTime ? parseDate(item.rankingPublishTime, 8) : undefined,
            ...(await getDetail(item.pageUrl, item.rankingCoverImage)),
        }),
        { concurrency: 3 }
    );

    return {
        title: response.tdk.title,
        description: response.tdk.description,
        link: `${baseUrl}/top/${type === 'design' ? 'index' : 'article'}`,
        item: items,
    };
}
