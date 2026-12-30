import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/xwfbh',
    categories: ['government'],
    example: '/gov/spp/xwfbh',
    name: '新闻发布会',
    maintainers: ['zhangsan-xyz'],
    handler,
    radar: [{ source: ['www.spp.gov.cn/spp/xwfbh/index.shtml'] }],
    features: { requirePuppeteer: false, antiCrawler: true, supportRadar: true },
    description: '订阅[新闻发布会](https://www.spp.gov.cn/spp/xwfbh/index.shtml)首页，每场一条，包含发布会介绍和按发言先后排列的文字实录。订阅网上发布厅的单篇稿件请使用 `/gov/spp/wsfbt`。',
};

function officialUrl(href: string, base: string) {
    const url = new URL(href, base);
    if (url.origin !== 'https://www.spp.gov.cn' || url.username || url.password) {
        throw new Error(`Unexpected SPP conference URL: ${url.href}`);
    }
    return url.href;
}

function getConference(link: string) {
    return cache.tryGet(`spp:xwfbh:${link}`, async () => {
        const response = await ofetch(link, { redirect: 'error' });
        const $ = load(response);
        const info = $('.toutright > ul');
        const date = /\d{4}年\d{1,2}月\d{1,2}日(?:\d{1,2}时(?:\d{1,2}分)?)?/.exec(info.find('li:first-child p').text())?.[0];
        const src = $('iframe[src$="/xwfb_wzsl.shtml"]').attr('src');
        if (!date || !src) {
            throw new Error(`Conference date or transcript link was not found: ${link}`);
        }

        const transcript = await ofetch(officialUrl(src, link), { redirect: 'error' });
        const page = load(transcript);
        const speeches = page('.wzslbox > .wzsl_q');
        if (!/\S/.test(speeches.text())) {
            throw new Error(`Conference transcript was not found: ${link}`);
        }
        // The live blog lists the closing remarks first.
        const heading = page('.wzsl h3').first();
        heading.children().remove();
        const body = $('<div>').append(info, heading, speeches.toArray().toReversed());
        body.find('script, style').remove();
        return {
            pubDate: parseDate(date, ['YYYY年M月D日H时m分', 'YYYY年M月D日H时', 'YYYY年M月D日'], 8),
            description: body.html(),
        };
    });
}

const link = 'https://www.spp.gov.cn/spp/xwfbh/index.shtml';

export async function getConferences(limit?: number) {
    const response = await ofetch(link, { redirect: 'error' });
    const $ = load(response);
    const entries = $('.list_img > ul > li .dd .tit a[href]').toArray();
    if (!entries.length) {
        throw new Error(`No SPP conferences found: ${link}`);
    }
    return pMap(
        entries.slice(0, limit),
        async (element) => {
            const anchor = $(element);
            const url = officialUrl(anchor.attr('href')!, link);
            const detail = await getConference(url);
            return { title: anchor.text(), link: url, guid: url, id: url, ...detail };
        },
        { concurrency: 3 }
    );
}

async function handler(ctx: Context) {
    return { title: '最高人民检察院 - 新闻发布会', link, item: await getConferences(getRouteLimit(ctx)) };
}
