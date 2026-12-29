import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/:channel/:category',
    categories: ['government'],
    example: '/gov/spc/zixun/104',
    parameters: {
        channel: '官网栏目网址中 gengduo 前的频道名，如 shenpan',
        category: 'gengduo 后的栏目数字 ID，如 77。也支持官网文件名，如 77.html 或 77_2.html',
    },
    name: '通用栏目',
    maintainers: ['zhangsan-xyz'],
    handler,
    features: { requirePuppeteer: false, supportRadar: true },
    description: `适用于官网路径为 \`/:channel/gengduo/:category.html\` 的文章列表。建议用数字 ID 订阅。即使从分页页面通过 Radar 订阅，也只读取栏目第一页，每篇文章对应一条订阅记录。

| 栏目示例                                                                 | 路由                  |
| :----------------------------------------------------------------------- | :-------------------- |
| [司法解释](https://www.court.gov.cn/fabu/gengduo/16.html)                | \`/gov/spc/fabu/16\`    |
| [指导案例](https://www.court.gov.cn/shenpan/gengduo/77.html)             | \`/gov/spc/shenpan/77\` |
| [第一巡回法庭工作动态](https://www.court.gov.cn/xunhui1/gengduo/82.html) | \`/gov/spc/xunhui1/82\` |
| [典型案例发布](https://www.court.gov.cn/zixun/gengduo/104.html)          | \`/gov/spc/zixun/104\`  |`,
    radar: [{ source: ['www.court.gov.cn/:channel/gengduo/:category'], target: '/:channel/:category' }],
};

function getArticle(link: string) {
    return cache.tryGet(`spc:article:${link}`, async () => {
        const response = await ofetch(link);
        const $ = load(response);
        const body = $('.txt_txt');
        body.find('script, style').remove();
        if (!/\S/.test(body.text()) && !body.find('img[src], img[data-src], img[data-original], video[src], audio[src], source[src], iframe[src], embed[src], object[data]').length) {
            throw new Error(`Article content was not found: ${link}`);
        }

        const metadata = $('.message li');
        const author = metadata
            .filter(':contains("来源")')
            .first()
            .text()
            .match(/来源[：:]\s*(\S.*)/)?.[1];
        const published = metadata
            .filter(':contains("发布时间")')
            .text()
            .match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)?.[0];
        return {
            author,
            description: body.html(),
            pubDate: published ? parseDate(published, 8) : undefined,
        };
    });
}

async function handler(ctx: Context) {
    const { channel, category } = ctx.req.param();
    const columnId = /^([1-9]\d*)(?:(?:_[1-9]\d*)?\.html)?$/.exec(category)?.[1];
    if (!/^[a-z][a-z0-9]*$/.test(channel) || !columnId) {
        throw new InvalidParameterError('Use the channel and column ID or filename, e.g. /gov/spc/shenpan/77.');
    }

    const link = `https://www.court.gov.cn/${channel}/gengduo/${columnId}.html`;
    const response = await ofetch(link);
    const $ = load(response);
    const column = $('.location span').last().text();
    const circuit = /^xunhui([1-6])$/.exec(channel)?.[1];
    const court = circuit ? `最高人民法院第${'一二三四五六'[Number(circuit) - 1]}巡回法庭` : '最高人民法院';
    const list = $('.sec_list > ul > li > a[href]')
        .toArray()
        .filter((element) => /^\/[a-z0-9]+\/xiangqing\/\d+\.html$/.test($(element).attr('href')!));

    // Detail timestamps may change the order of articles published on the same day.
    const limit = ctx.req.query('sorted') === 'false' ? getRouteLimit(ctx) : undefined;
    const items = await pMap(
        list.slice(0, limit),
        async (element) => {
            const anchor = $(element);
            const url = new URL(anchor.attr('href')!, link).href;
            const detail = await getArticle(url);
            return {
                title: anchor.attr('title') || anchor.text() || url,
                link: url,
                guid: url,
                id: url,
                ...detail,
                pubDate: detail.pubDate ?? parseDate(anchor.siblings('.date').text(), 8),
            };
        },
        { concurrency: 3 }
    );

    return { title: `${court} - ${column}`, link, item: items };
}
