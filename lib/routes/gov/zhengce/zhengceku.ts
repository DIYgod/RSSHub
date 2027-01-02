import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://sousuo.www.gov.cn';
const libraries = {
    gwywj: { title: '国务院文件', type: 'zhengcelibrary_gw' },
    bmwj: { title: '国务院部门文件', type: 'zhengcelibrary_bm' },
};

export const route: Route = {
    path: '/zhengceku/:department',
    categories: ['government'],
    example: '/gov/zhengce/zhengceku/bmwj',
    parameters: { department: '库名，`gwywj` 为国务院文件，`bmwj` 为国务院部门文件' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '政策文件库',
    maintainers: ['zxx-457'],
    handler,
};

async function handler(ctx) {
    const department = ctx.req.param('department');
    if (!Object.hasOwn(libraries, department)) {
        throw new InvalidParameterError(`Invalid department: ${department}. Supported departments: ${Object.keys(libraries).join(', ')}.`);
    }
    const { title, type } = libraries[department];

    // The static list pages stopped updating in early 2026, the site now links to this library.
    const response = await ofetch(`${rootUrl}/search-gov/data`, {
        query: { t: type, q: '', p: 1, n: getRouteLimit(ctx, 20) },
    });

    return {
        title: `${title} - 政府文件库`,
        description: '政府文件库, 当页的所有列表',
        link: `${rootUrl}/zcwjk/policyDocumentLibrary?q=&t=${type}`,
        item: response.searchVO.listVO.map((item) => ({
            title: item.title,
            description: item.summary,
            link: item.url,
            pubDate: parseDate(item.pubtime),
            author: item.puborg,
        })),
    };
}
