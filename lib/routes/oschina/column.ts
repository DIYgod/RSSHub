import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Language, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate, parseRelativeDate } from '@/utils/time';

import { getBlog, getNews } from './utils';

interface User {
    name: string;
    spaceUrl: string;
    portraitUrl: string;
}

// result is null for articles the site has withdrawn
interface NewsResponse {
    result: {
        id: number;
        title: string;
        detail: string;
        pubTime: string;
        lastUpdate: string;
        tags: string | null;
        coverUrl: string;
        userVo: User;
    } | null;
}

interface BlogResponse {
    result: {
        id: number;
        title: string;
        content: string;
        createTime: string;
        tags: string | null;
        shareImage: string;
        userVo: User;
    } | null;
}

const getAuthor = (user: User) => [{ name: user.name, url: user.spaceUrl, avatar: user.portraitUrl }];

// a column mixes news, blog posts and questions
const getArticle = async (link: string) => {
    const path = new URL(link).pathname.split('/');
    if (path.at(-2) === 'blog') {
        const { result: blog }: BlogResponse = await getBlog(Number(path.at(-1)));
        if (!blog) {
            return {};
        }

        return {
            title: blog.title,
            description: blog.content,
            pubDate: parseDate(blog.createTime, 8),
            category: blog.tags ? blog.tags.split(',') : undefined,
            author: getAuthor(blog.userVo),
            image: blog.shareImage,
            guid: `oschina:blog:${blog.id}`,
        };
    }
    if (path[1] === 'question') {
        const response = await ofetch(link);
        const $ = load(response);
        return { description: $('#articleContent').html() };
    }

    const { result: news }: NewsResponse = await getNews(Number(path[2]));
    if (!news) {
        return {};
    }

    return {
        title: news.title,
        description: news.detail,
        pubDate: parseDate(news.pubTime, 8),
        updated: parseDate(news.lastUpdate),
        category: news.tags ? news.tags.split(',') : undefined,
        author: getAuthor(news.userVo),
        image: news.coverUrl,
        guid: `oschina:news:${news.id}`,
    };
};

const handler = async (ctx: Context): Promise<Data> => {
    const { id } = ctx.req.param();
    const limit = getRouteLimit(ctx, 10);
    const baseUrl = 'https://www.oschina.net';
    const targetUrl = new URL(`news/column?columnId=${id}`, baseUrl).href;

    const response = await ofetch(targetUrl);
    const $ = load(response);
    const language = ($('html').attr('lang') ?? 'zh-CN') as Language;

    const list = $('div.news-item')
        .slice(0, limit)
        .toArray()
        .map((element) => {
            const $element = $(element);
            const meta = $element.find('.extraOptionList .item').first();
            const date = meta.text().split('·', 2)[1].trim();

            return {
                title: $element.find('.title').attr('title')!,
                description: $element.find('.line-clamp').text(),
                link: $element.attr('data-url')!,
                pubDate: date.includes('/') ? parseDate(date, ['YYYY/MM/DD HH:mm', 'MM/DD HH:mm'], 8) : parseRelativeDate(date, 8),
                author: meta.find('a').text(),
            };
        });
    const items: DataItem[] = await pMap(
        list,
        async (item) => {
            const details = await cache.tryGet(`oschina:column:${item.link}`, () => getArticle(item.link));
            return { ...item, ...details, language };
        },
        { concurrency: 3 }
    );
    const author = $('a.logo').attr('title');

    return {
        title: `${author} - ${$('div#tabDropdownListOpen a.selected').text()}`,
        description: $('meta[name="description"]').attr('content'),
        link: targetUrl,
        item: items,
        image: $('a.logo img').attr('src'),
        author,
        language,
        id: $('val[data-name="weixinShareUrl"]').attr('data-value'),
    };
};

export const route: Route = {
    path: '/column/:id',
    name: '专栏',
    url: 'www.oschina.net',
    maintainers: ['nczitzk'],
    handler,
    example: '/oschina/column/14',
    parameters: {
        id: '专栏 id，可在对应专栏页 URL 中找到',
    },
    description: `::: tip
若订阅 [开源安全专栏](https://www.oschina.net/news/column?columnId=14)，网址为 \`https://www.oschina.net/news/column?columnId=14\`，请截取 \`https://www.oschina.net/news/column?columnId=\` 到末尾的部分 \`14\` 作为 \`id\` 参数填入，此时目标路由为 [\`/oschina/column/14\`](https://rsshub.app/oschina/column/14)。
:::

<details>
<summary>更多专栏</summary>

| 名称            | ID |
| --------------- | -- |
| 古典主义 Debian | 4  |
| 自由 & 开源     | 5  |
| 溯源            | 6  |
| 开源先懂协议    | 7  |
| 开源变局        | 8  |
| 创造者说        | 9  |
| 精英主义 BSD    | 10 |
| 苹果有开源      | 11 |
| 开源访谈        | 12 |
| 抱团找组织      | 13 |
| 开源安全        | 14 |
| OSPO            | 15 |
| 创业小辑        | 16 |
| 星推荐          | 17 |
| 单口开源        | 18 |
| 编辑部观察直播  | 19 |
| 开源商业化      | 20 |
| ChatGPT 专题    | 21 |
| 开源新思        | 24 |
| 开源日报        | 25 |
| 大模型思辨      | 26 |
| 家里有个程序员  | 27 |
| 开源漫谈        | 23 |

</details>`,
    categories: ['programming'],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportRadar: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    view: ViewType.Articles,
};
