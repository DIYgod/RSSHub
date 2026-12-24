import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Language, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate, parseRelativeDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

const processMenu = (data: any[]) => {
    const result = {};

    const processMenuItem = (item, parentPath = '', parentUrl?, parentShort?) => {
        const currentPath = parentPath ? `${parentPath}/${item.name}` : item.name;
        const currentUrl = item.url || parentUrl || item.api;
        const currentApiUrl = item.api || item.children?.[0]?.api;
        const currentShort = parentShort || currentUrl?.split('/channel/').pop();

        if (currentUrl && currentApiUrl) {
            result[currentPath] = {
                url: currentUrl,
                apiUrl: currentApiUrl,
                short: currentShort || '',
            };
        }

        if (item.children && item.children.length > 0) {
            for (const child of item.children) {
                processMenuItem(child, currentPath, currentUrl, currentShort);
            }
        }
    };

    for (const item of data) {
        processMenuItem(item);
    }

    return result;
};

const handler = async (ctx: Context): Promise<Data> => {
    const { name = '热点' } = ctx.req.param();
    const limit = getRouteLimit(ctx, 30);

    const domain = 'm.21jingji.com';
    const baseUrl = `https://${domain}`;
    const staticBaseUrl = 'https://static.21jingji.com';
    const menuUrl: string = new URL('m/webMenu.json', staticBaseUrl).href;

    const menuResponse = await ofetch(menuUrl);
    const menu = processMenu(menuResponse);

    if (!menu.hasOwnProperty(name)) {
        throw new InvalidParameterError('Invalid channel name');
    }

    const currentChannel = menu[name];

    const apiUrl: string = new URL(currentChannel.apiUrl, baseUrl).href;
    const targetUrl: string = new URL(`#${currentChannel.url}`, baseUrl).href;
    const authUrl: string = new URL('reader/cbhChannelAuth', baseUrl).href;

    const targetResponse = await ofetch(targetUrl);
    const $: CheerioAPI = load(targetResponse);
    const language = ($('html').attr('lang') ?? 'zh-CN') as Language;

    const authResponse = await ofetch(authUrl, {
        method: 'POST',
        responseType: 'json',
    });

    const response = await ofetch(apiUrl, {
        query: {
            short: currentChannel.short,
            type: 'json',
            page: 1,
        },
        headers: {
            authorization: authResponse.token,
            host: domain,
            referer: baseUrl,
        },
    });

    let items: DataItem[] = JSON.parse(response)
        .slice(0, limit)
        .map((item): DataItem => {
            const title: string = item.title;
            const pubDate: string = item.inputtime;
            const linkUrl: string | undefined = item.url;
            const categories: string[] = [...new Set<string>((item.keywords ?? '').split(/,/).filter(Boolean))];
            const authors: DataItem['author'] = [...new Set([item.mp?.name, item.author, item.editor, item.source].filter(Boolean))].map((name) => ({
                name,
            }));
            const guid = `21jingji-${item.id}`;
            const image: string | undefined = item.image ?? item.thumb ?? item.listthumb;
            const updated: number | string = item.updatetime;

            const processedItem: DataItem = {
                title,
                description: item.description,
                pubDate: pubDate ? parseRelativeDate(pubDate, 8) : undefined,
                link: linkUrl,
                category: categories,
                author: authors,
                guid,
                id: guid,
                image,
                banner: image,
                updated: updated ? parseDate(updated, 'X') : undefined,
                language,
            };

            return processedItem;
        });

    items = (
        await Promise.all(
            items.map((item) => {
                // only follow links on the site itself
                if (!isOnSite(item.link, '21jingji.com')) {
                    return item;
                }

                return cache.tryGet(item.link!, async (): Promise<DataItem> => {
                    const detailResponse = await ofetch(item.link!);
                    const $$: CheerioAPI = load(detailResponse);

                    $$('div.rela-box').remove();
                    $$('div.copyright').remove();

                    const title: string = $$('div.titleHead h1').text() || item.title;
                    const description: string = $$('div.main_content, div.txtContent').html() || item.description || '';
                    const pubDateStr: string | undefined = $$('div.author-infos span')
                        .text()
                        .match(/(\d{4}-\d{2}-\d{2}\s\d{2}:\d{2})/)?.[1];
                    const categories: DataItem['category'] = $$('meta[name="keywords"]').attr('content')?.split(/,/) ?? item.category ?? [];
                    const upDatedStr: string | undefined = pubDateStr;

                    const processedItem: DataItem = {
                        title,
                        description,
                        pubDate: pubDateStr ? parseDate(pubDateStr, 8) : item.pubDate,
                        category: categories,
                        content: {
                            html: description,
                            text: description,
                        },
                        updated: upDatedStr ? parseDate(upDatedStr, 8) : item.updated,
                        language,
                    };

                    return {
                        ...item,
                        ...processedItem,
                    };
                });
            })
        )
    ).filter((_): _ is DataItem => true);

    const author: string = $('title').text();

    return {
        title: `${author} - ${name}`,
        description: $('meta[name=description]').attr('content'),
        link: targetUrl,
        item: items,
        allowEmpty: true,
        author,
        language,
        id: targetUrl,
    };
};

export const route: Route = {
    path: '/channel/:name{.+}?',
    name: '频道',
    url: 'm.21jingji.com',
    maintainers: ['nczitzk'],
    handler,
    example: '/21caijing/channel/热点',
    parameters: {
        name: '频道名称，默认为热点，可在对应分类页 URL 中找到',
    },
    description: `::: tip
若订阅 [热点](https://m.21jingji.com/#/)，请将 \`热点\` 作为 \`name\` 参数填入，此时目标路由为 [\`/21caijing/channel/热点\`](https://rsshub.app/21caijing/channel/热点)。

若订阅 [金融 - 银行](https://m.21jingji.com/#/channel/finance)，请将 \`金融/银行\` 作为 \`name\` 参数填入，此时目标路由为 [\`/21caijing/channel/金融/银行\`](https://rsshub.app/21caijing/channel/金融/银行)。
:::

| 频道                                                  | 子频道                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [热点](https://rsshub.app/21caijing/channel/热点)     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 学习                                                  | [学习 / 快学经济](https://rsshub.app/21caijing/channel/学习/快学经济)、[学习 / 政策动向](https://rsshub.app/21caijing/channel/学习/政策动向)、[学习 / 广东行动](https://rsshub.app/21caijing/channel/学习/广东行动)、[学习 / 经济名场面](https://rsshub.app/21caijing/channel/学习/经济名场面)                                                                                                                                                                                         |
| [宏观](https://rsshub.app/21caijing/channel/宏观)     | [宏观 / 动态](https://rsshub.app/21caijing/channel/宏观/动态)、[宏观 / 政声](https://rsshub.app/21caijing/channel/宏观/政声)、[宏观 / 观察](https://rsshub.app/21caijing/channel/宏观/观察)                                                                                                                                                                                                                                                                                            |
| [金融](https://rsshub.app/21caijing/channel/金融)     | [金融 / 动态](https://rsshub.app/21caijing/channel/金融/动态)、[金融 / 银行](https://rsshub.app/21caijing/channel/金融/银行)、[金融 / 资管](https://rsshub.app/21caijing/channel/金融/资管)                                                                                                                                                                                                                                                                                            |
| [证券](https://rsshub.app/21caijing/channel/证券)     | [证券 / 动态](https://rsshub.app/21caijing/channel/证券/动态)、[证券 / 监管](https://rsshub.app/21caijing/channel/证券/监管)、[证券 / 基金](https://rsshub.app/21caijing/channel/证券/基金)、[证券 / 券商](https://rsshub.app/21caijing/channel/证券/券商)                                                                                                                                                                                                                             |
| [公司](https://rsshub.app/21caijing/channel/公司)     | [公司 / 动态](https://rsshub.app/21caijing/channel/公司/动态)、[公司 / 科技](https://rsshub.app/21caijing/channel/公司/科技)、[公司 / 消费](https://rsshub.app/21caijing/channel/公司/消费)、[公司 / 汽车](https://rsshub.app/21caijing/channel/公司/汽车)、[公司 / 医药](https://rsshub.app/21caijing/channel/公司/医药)                                                                                                                                                              |
| [粤港澳](https://rsshub.app/21caijing/channel/粤港澳) |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [全球](https://rsshub.app/21caijing/channel/全球)     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [评论](https://rsshub.app/21caijing/channel/评论)     | [评论 / 动态](https://rsshub.app/21caijing/channel/评论/动态)、[评论 / 21 评论](https://rsshub.app/21caijing/channel/评论/21评论)、[评论 / 财经早察](https://rsshub.app/21caijing/channel/评论/财经早察)、[评论 / 南财快评](https://rsshub.app/21caijing/channel/评论/南财快评)、[评论 / 21 专栏](https://rsshub.app/21caijing/channel/评论/21专栏)、[评论 / 21 专访](https://rsshub.app/21caijing/channel/评论/21专访)、[评论 / 人文](https://rsshub.app/21caijing/channel/评论/人文) |
| [直播](https://rsshub.app/21caijing/channel/直播)     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |`,
    categories: ['finance'],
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
            title: '热点',
            source: ['m.21jingji.com/#/'],
            target: '/channel/热点',
        },
        {
            title: '学习/快学经济',
            source: ['m.21jingji.com/#/jujiao/xxjjIndexV3'],
            target: '/channel/学习/快学经济',
        },
        {
            title: '学习/政策动向',
            source: ['m.21jingji.com/#/jujiao/xxjjIndexV3'],
            target: '/channel/学习/政策动向',
        },
        {
            title: '学习/广东行动',
            source: ['m.21jingji.com/#/jujiao/xxjjIndexV3'],
            target: '/channel/学习/广东行动',
        },
        {
            title: '学习/经济名场面',
            source: ['m.21jingji.com/#/jujiao/xxjjIndexV3'],
            target: '/channel/学习/经济名场面',
        },
        {
            title: '宏观',
            source: ['m.21jingji.com/#/channel/politics'],
            target: '/channel/宏观',
        },
        {
            title: '宏观/动态',
            source: ['m.21jingji.com/#/channel/politics'],
            target: '/channel/宏观/动态',
        },
        {
            title: '宏观/政声',
            source: ['m.21jingji.com/#/channel/politics'],
            target: '/channel/宏观/政声',
        },
        {
            title: '宏观/观察',
            source: ['m.21jingji.com/#/channel/politics'],
            target: '/channel/宏观/观察',
        },
        {
            title: '金融',
            source: ['m.21jingji.com/#/channel/finance'],
            target: '/channel/金融',
        },
        {
            title: '金融/动态',
            source: ['m.21jingji.com/#/channel/finance'],
            target: '/channel/金融/动态',
        },
        {
            title: '金融/银行',
            source: ['m.21jingji.com/#/channel/finance'],
            target: '/channel/金融/银行',
        },
        {
            title: '金融/资管',
            source: ['m.21jingji.com/#/channel/finance'],
            target: '/channel/金融/资管',
        },
        {
            title: '证券',
            source: ['m.21jingji.com/#/channel/capital'],
            target: '/channel/证券',
        },
        {
            title: '证券/动态',
            source: ['m.21jingji.com/#/channel/capital'],
            target: '/channel/证券/动态',
        },
        {
            title: '证券/监管',
            source: ['m.21jingji.com/#/channel/capital'],
            target: '/channel/证券/监管',
        },
        {
            title: '证券/基金',
            source: ['m.21jingji.com/#/channel/capital'],
            target: '/channel/证券/基金',
        },
        {
            title: '证券/券商',
            source: ['m.21jingji.com/#/channel/capital'],
            target: '/channel/证券/券商',
        },
        {
            title: '公司',
            source: ['m.21jingji.com/#/channel/company'],
            target: '/channel/公司',
        },
        {
            title: '公司/动态',
            source: ['m.21jingji.com/#/channel/company'],
            target: '/channel/公司/动态',
        },
        {
            title: '公司/科技',
            source: ['m.21jingji.com/#/channel/company'],
            target: '/channel/公司/科技',
        },
        {
            title: '公司/消费',
            source: ['m.21jingji.com/#/channel/company'],
            target: '/channel/公司/消费',
        },
        {
            title: '公司/汽车',
            source: ['m.21jingji.com/#/channel/company'],
            target: '/channel/公司/汽车',
        },
        {
            title: '公司/医药',
            source: ['m.21jingji.com/#/channel/company'],
            target: '/channel/公司/医药',
        },
        {
            title: '粤港澳',
            source: ['m.21jingji.com/#/channel/GHM_GreaterBay'],
            target: '/channel/粤港澳',
        },
        {
            title: '全球',
            source: ['m.21jingji.com/#/channel/global'],
            target: '/channel/全球',
        },
        {
            title: '评论',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论',
        },
        {
            title: '评论/动态',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/动态',
        },
        {
            title: '评论/21评论',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/21评论',
        },
        {
            title: '评论/财经早察',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/财经早察',
        },
        {
            title: '评论/南财快评',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/南财快评',
        },
        {
            title: '评论/21专栏',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/21专栏',
        },
        {
            title: '评论/21专访',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/21专访',
        },
        {
            title: '评论/人文',
            source: ['m.21jingji.com/#/channel/opinion'],
            target: '/channel/评论/人文',
        },
        {
            title: '直播',
            source: ['m.21jingji.com/#/channel/live'],
            target: '/channel/直播',
        },
    ],
    view: ViewType.Articles,
};
