import { load } from 'cheerio';
import type { Context } from 'hono';
import { FetchError } from 'ofetch';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate, parseDateStrict } from '@/utils/time';

const baseUrl = 'https://gr.uestc.edu.cn/';

const dateTimeRegex = /(\d{4}年\d{2}月\d{2}日 \d{2}:\d{2})/;

const typeUrlMap = {
    important: 'yzgg/zygg.htm',
    teaching: 'yzgg/jxgl.htm',
    degree: 'yzgg/xwgl.htm',
    student: 'yzgg/xsgl.htm',
    practice: 'yzgg/jysj.htm',
};

const typeNameMap = {
    important: '重要公告',
    teaching: '教学管理',
    degree: '学位管理',
    student: '学生管理',
    practice: '就业实践',
};

export const route: Route = {
    path: '/gr/:type?',
    categories: ['university'],
    example: '/uestc/gr/student',
    parameters: { type: '默认为 `important`' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['gr.uestc.edu.cn/'],
        },
    ],
    name: '研究生院',
    maintainers: ['huyyi', 'mobyw'],
    handler,
    url: 'gr.uestc.edu.cn/',
    description: `\
| 重要公告  | 教学管理 | 学位管理 | 学生管理 | 就业实践 |
| --------- | -------- | -------- | -------- | -------- |
| important | teaching | degree   | student  | practice |`,
};

async function handler(ctx: Context): Promise<Data> {
    const type = ctx.req.param('type') || 'important';
    if (!Object.hasOwn(typeUrlMap, type)) {
        throw new InvalidParameterError('type not supported');
    }
    const typeName = typeNameMap[type];

    const indexUrl = new URL(typeUrlMap[type], baseUrl).href;
    const indexContent = await ofetch(indexUrl);

    const $ = load(indexContent);
    const entries = $('.inner-s2 li > a').toArray();

    const out = await pMap(
        entries,
        async (entry) => {
            const element = $(entry);
            const newsTitle = element.find('h3').text();
            const newsLink = new URL(element.attr('href')!, indexUrl).href;

            const newsDetail = await cache.tryGet(`uestc:gr:v3:${newsLink}`, async () => {
                let newsContent;
                try {
                    newsContent = await ofetch(newsLink);
                } catch (error) {
                    // a removed notice can stay in the list, keep the list item then
                    if (error instanceof FetchError && error.statusCode === 404) {
                        return { pubDate: parseDate(`${element.find('time em').text()}-${element.find('time span').text()}`, 8) };
                    }
                    throw error;
                }
                const content = load(newsContent);

                const basicInfo = content('.dtl-tit .cont').text();
                const match = dateTimeRegex.exec(basicInfo);

                return {
                    pubDate: match ? parseDateStrict(match[1], 'YYYY年MM月DD日 HH:mm', 8) : undefined,
                    description: content('.dtl-txt').html(),
                };
            });

            return { title: newsTitle, link: newsLink, ...newsDetail };
        },
        { concurrency: 3 }
    );

    return {
        title: `研究生院通知（${typeName}）`,
        link: baseUrl,
        description: `电子科技大学研究生院通知（${typeName}）`,
        item: out,
    };
}
