import { load } from 'cheerio';
import pMap from 'p-map';

import NotFoundError from '@/errors/types/not-found';
import type { Route } from '@/types';
import { ViewType } from '@/types';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

import { normalizeUrl } from './templates/work';
import { getDetail } from './utils';

export const route: Route = {
    path: '/user/:uid',
    categories: ['design'],
    view: ViewType.Pictures,
    example: '/zcool/user/531343',
    parameters: { uid: '用户 ID，即个人主页 `https://www.zcool.com.cn/u/` 后的部分' },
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
            source: ['www.zcool.com.cn/u/:id'],
            target: '/user/:id',
        },
    ],
    name: '用户作品',
    description: '站酷的个人主页 `https://www.zcool.com.cn/u/568339` 对应 rss 路径 `/zcool/user/568339`。站酷已停用个性域名，如 `https://baiyong.zcool.com.cn`，请改用用户 ID',
    maintainers: ['junbaor'],
    handler,
};

async function handler(ctx) {
    const uid = ctx.req.param('uid');
    const link = `https://www.zcool.com.cn/u/${uid}`;
    const { data: response } = await got(link);
    const $ = load(response);
    const { seo, userInfo, workList, message } = JSON.parse($('script#__NEXT_DATA__').text()).props.pageProps;
    if (!workList) {
        throw new NotFoundError(`ZCOOL user ${uid} is unavailable: ${message}`);
    }

    const items = await pMap(
        workList,
        async (item: any) => ({
            title: item.title,
            link: item.pageUrl,
            pubDate: item.publishTime ? parseDate(item.publishTime, 'x') : undefined,
            category: [item.objectTypeStr, item.cateStr, item.subCateStr, ...item.tags],
            ...(await getDetail(item.pageUrl, item.cover)),
        }),
        { concurrency: 3 }
    );

    return {
        title: seo.title,
        description: seo.description,
        image: normalizeUrl(userInfo.avatar),
        link,
        item: items,
    };
}
