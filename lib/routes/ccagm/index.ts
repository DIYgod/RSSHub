import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Element } from 'domhandler';
import type { Context } from 'hono';

import type { Data, DataItem, Language, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

const handler = async (ctx: Context): Promise<Data> => {
    const { category = 'xh-activity/activities-huiyi' } = ctx.req.param();
    const limit = getRouteLimit(ctx, 10);

    const baseUrl = 'http://www.ccagm.org.cn';
    const targetUrl = `${baseUrl}/${category}`;

    const response = await ofetch(targetUrl);
    const $: CheerioAPI = load(response);
    const language = ($('html').attr('lang') ?? 'zh') as Language;

    let items: DataItem[] = $('ul.news_list li a')
        .slice(0, limit)
        .toArray()
        .map((el) => {
            const $el: Cheerio<Element> = $(el);

            const title: string = $el.attr('title') ?? $el.find('span.fl').text();
            const pubDateStr: string | undefined = $el.find('span.fr').text();
            const linkUrl: string | undefined = $el.attr('href');
            const upDatedStr: string | undefined = pubDateStr;

            const processedItem: DataItem = {
                title,
                pubDate: pubDateStr ? parseDate(pubDateStr, 8) : undefined,
                link: linkUrl,
                updated: upDatedStr ? parseDate(upDatedStr, 8) : undefined,
                language,
            };

            return processedItem;
        });

    items = await Promise.all(
        items.map((item) => {
            // only follow links on the site itself
            if (!isOnSite(item.link, 'ccagm.org.cn')) {
                return item;
            }

            return cache.tryGet(item.link!, async (): Promise<DataItem> => {
                const detailResponse = await ofetch(item.link!);
                const $$: CheerioAPI = load(detailResponse);

                const title: string = $$('h2.center').text();
                const description = $$('div.newsview').html();

                const processedItem: DataItem = {
                    title,
                    description,
                    content: {
                        html: description,
                        text: $$('div.newsview').text(),
                    },
                    language,
                };

                return {
                    ...item,
                    ...processedItem,
                };
            });
        })
    );

    return {
        title: `${$('title').text()}${$('span.titlespan').text() ? ` - ${$('span.titlespan').text()}` : ''}`,
        description: $('meta[name="description"]').attr('content'),
        link: targetUrl,
        item: items,
        image: $('a.logo img').attr('src'),
        author: $('meta[name="keywords"]').attr('content'),
        language,
        id: targetUrl,
    };
};

export const route: Route = {
    path: '/:category{.+}?',
    name: '栏目',
    url: 'www.ccagm.org.cn',
    maintainers: ['nczitzk'],
    handler,
    example: '/ccagm/xh-activity/activities-huiyi',
    parameters: {
        category: {
            description: '分类，默认为 `xh-activity/activities-huiyi`，即工作动态，可在对应分类页 URL 中找到',
            options: [
                {
                    label: '工作动态',
                    value: 'xh-activity/activities-huiyi',
                },
                {
                    label: '研究报告',
                    value: 'xh-activity/xin-wen-fa-yan-ren',
                },
                {
                    label: '调研与报告',
                    value: 'xh-activity/bg-yj',
                },
                {
                    label: '行业新闻',
                    value: 'hang-ye-dong-tai/members-info',
                },
                {
                    label: '行业研究',
                    value: 'hang-ye-dong-tai/bg-yj',
                },
                {
                    label: '政策法规',
                    value: 'industry-policy/policies-regulations',
                },
                {
                    label: '标准指南',
                    value: 'industry-policy/industry-standard',
                },
                {
                    label: '理论学习',
                    value: 'dang-jian-yin-ling/dang-jian-dong-tai',
                },
                {
                    label: '创新案例',
                    value: 'resource',
                },
                {
                    label: '总结报告',
                    value: 'xin-xi-gong-kai/download',
                },
            ],
        },
    },
    description: `::: tip
订阅 [工作动态](http://www.ccagm.org.cn/xh-activity/activities-huiyi.html)，其源网址为 \`http://www.ccagm.org.cn/xh-activity/activities-huiyi.html\`，请参考该 URL 指定部分构成参数，此时路由为 [\`/ccagm/xh-activity/activities-huiyi\`](https://rsshub.app/ccagm/xh-activity/activities-huiyi)。
:::

<details>
  <summary>更多分类</summary>

| 栏目                                                                           | ID                                                                                                      |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| [工作动态](http://www.ccagm.org.cn/xh-activity/activities-huiyi.html)          | [xh-activity/activities-huiyi](https://rsshub.app/ccagm/xh-activity/activities-huiyi)                   |
| [研究报告](http://www.ccagm.org.cn/xh-activity/xin-wen-fa-yan-ren.html)        | [xh-activity/xin-wen-fa-yan-ren](https://rsshub.app/ccagm/xh-activity/xin-wen-fa-yan-ren)               |
| [调研与报告](http://www.ccagm.org.cn/xh-activity/bg-yj.html)                   | [xh-activity/bg-yj](https://rsshub.app/ccagm/xh-activity/bg-yj)                                         |
| [行业新闻](http://www.ccagm.org.cn/hang-ye-dong-tai/members-info.html)         | [hang-ye-dong-tai/members-info](https://rsshub.app/ccagm/hang-ye-dong-tai/members-info)                 |
| [行业研究](http://www.ccagm.org.cn/hang-ye-dong-tai/bg-yj.html)                | [hang-ye-dong-tai/bg-yj](https://rsshub.app/ccagm/hang-ye-dong-tai/bg-yj)                               |
| [政策法规](http://www.ccagm.org.cn/industry-policy/policies-regulations.html)  | [industry-policy/policies-regulations](https://rsshub.app/ccagm/industry-policy/policies-regulations)   |
| [标准指南](http://www.ccagm.org.cn/industry-policy/industry-standard.html)     | [industry-policy/industry-standard](https://rsshub.app/ccagm/industry-policy/industry-standard)         |
| [理论学习](http://www.ccagm.org.cn/dang-jian-yin-ling/dang-jian-dong-tai.html) | [dang-jian-yin-ling/dang-jian-dong-tai](https://rsshub.app/ccagm/dang-jian-yin-ling/dang-jian-dong-tai) |
| [创新案例](http://www.ccagm.org.cn/resource.html)                              | [resource](https://rsshub.app/ccagm/resource)                                                           |
| [总结报告](http://www.ccagm.org.cn/xin-xi-gong-kai/download.html)              | [xin-xi-gong-kai/download](https://rsshub.app/ccagm/xin-xi-gong-kai/download)                           |

</details>`,
    categories: ['new-media'],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportRadar: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.ccagm.org.cn/'],
            target: '/xh-activity/activities-huiyi',
        },
        {
            title: '工作动态',
            source: ['www.ccagm.org.cn/xh-activity/activities-huiyi', 'www.ccagm.org.cn/xh-activity/activities-huiyi.html'],
            target: '/xh-activity/activities-huiyi',
        },
        {
            title: '研究报告',
            source: ['www.ccagm.org.cn/xh-activity/xin-wen-fa-yan-ren', 'www.ccagm.org.cn/xh-activity/xin-wen-fa-yan-ren.html'],
            target: '/xh-activity/xin-wen-fa-yan-ren',
        },
        {
            title: '调研与报告',
            source: ['www.ccagm.org.cn/xh-activity/bg-yj', 'www.ccagm.org.cn/xh-activity/bg-yj.html'],
            target: '/xh-activity/bg-yj',
        },
        {
            title: '行业新闻',
            source: ['www.ccagm.org.cn/hang-ye-dong-tai/members-info', 'www.ccagm.org.cn/hang-ye-dong-tai/members-info.html'],
            target: '/hang-ye-dong-tai/members-info',
        },
        {
            title: '行业研究',
            source: ['www.ccagm.org.cn/hang-ye-dong-tai/bg-yj', 'www.ccagm.org.cn/hang-ye-dong-tai/bg-yj.html'],
            target: '/hang-ye-dong-tai/bg-yj',
        },
        {
            title: '政策法规',
            source: ['www.ccagm.org.cn/industry-policy/policies-regulations', 'www.ccagm.org.cn/industry-policy/policies-regulations.html'],
            target: '/industry-policy/policies-regulations',
        },
        {
            title: '标准指南',
            source: ['www.ccagm.org.cn/industry-policy/industry-standard', 'www.ccagm.org.cn/industry-policy/industry-standard.html'],
            target: '/industry-policy/industry-standard',
        },
        {
            title: '理论学习',
            source: ['www.ccagm.org.cn/dang-jian-yin-ling/dang-jian-dong-tai', 'www.ccagm.org.cn/dang-jian-yin-ling/dang-jian-dong-tai.html'],
            target: '/dang-jian-yin-ling/dang-jian-dong-tai',
        },
        {
            title: '创新案例',
            source: ['www.ccagm.org.cn/resource', 'www.ccagm.org.cn/resource.html'],
            target: '/resource',
        },
        {
            title: '总结报告',
            source: ['www.ccagm.org.cn/xin-xi-gong-kai/download', 'www.ccagm.org.cn/xin-xi-gong-kai/download.html'],
            target: '/xin-xi-gong-kai/download',
        },
    ],
    view: ViewType.Articles,
};
