import type { Route } from '@/types';
import got from '@/utils/got';

export const route: Route = {
    path: '/celebrity/:id/:sort?',
    categories: ['social-media'],
    example: '/douban/celebrity/1274261',
    parameters: { id: '电影人 id', sort: '排序方式，缺省为 `time`（时间排序），可为 `vote` （评价排序）' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '电影人',
    maintainers: ['minimalistrojan'],
    handler,
};

async function handler(ctx) {
    const id = ctx.req.param('id');
    const sort = ctx.req.param('sort') || 'time';

    // The web page redirects to a verification page, the mobile API does not
    const api = `https://m.douban.com/rexxar/api/v2/celebrity/${id}`;
    const headers = { Referer: 'https://m.douban.com/' };
    const [{ data: celebrity }, { data }] = await Promise.all([got(api, { headers }), got(`${api}/works?sort=${sort}&start=0&count=20`, { headers })]);

    return {
        title: `豆瓣电影人 - ${celebrity.title}`,
        link: `https://movie.douban.com/celebrity/${id}/movies?sortby=${sort}`,
        item: data.works.map(({ roles, work }) => ({
            title: `《${work.title}》（${work.year}）【${roles.join(' / ')}】`,
            description: `<img src="${work.cover_url}"/><br/>主演：${work.actors.map((actor) => actor.name).join(' / ')}<br/>评分：${work.rating?.value || work.null_rating_reason}`,
            link: work.url,
        })),
    };
}
