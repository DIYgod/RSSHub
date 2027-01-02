import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

export const columns = {
    zgjdxal: '典型案例',
    jczdal: '指导性案例',
    gjybs: '最高检新闻',
    wsfbt: '网上发布厅',
    dfjcdt: '地方动态',
    tzgg1: '通知公告',
    flfg: '法律规章',
    qwfb: '权威发布',
    tpxw: '图片',
};

export const route: Route = {
    path: '/:category',
    categories: ['government'],
    example: '/gov/spp/zgjdxal',
    parameters: { category: '官网 /spp/ 与 /index.shtml 之间的单级栏目代码，如 gjybs' },
    name: '通用栏目',
    maintainers: ['zhangsan-xyz'],
    handler,
    features: { requirePuppeteer: false, antiCrawler: true, supportRadar: true },
    description: `适用于官网 \`/spp/:category/index.shtml\` 下的文章和图片列表。只读取首页，按年份分组时只取当前选中的年份。每篇文章对应一条订阅记录，同一批次中的案例不拆分。不适用于专题、外站链接或多级栏目。

网上发布厅的多页稿件按原链接中的数字锚点（如 \`#2\`）提取指定页。无锚点时显示第一页正文，末尾附其余各页的链接。\`#allContent\` 保留全部稿件。

| 栏目 | 路由 |
| --- | --- |
${Object.entries(columns)
    .map(([code, name]) => `| [${name}](https://www.spp.gov.cn/spp/${code}/index.shtml) | \`/gov/spp/${code}\` |`)
    .join('\n')}`,
    radar: Object.entries(columns).map(([code, title]) => ({
        title,
        source: [`www.spp.gov.cn/spp/${code}/index.shtml`],
        target: `/${code}`,
    })),
};

function articleDate(text: string) {
    const match = /(\d{4})[-年](\d{1,2})[-月](\d{1,2})/.exec(text);
    return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : undefined;
}

// Photo columns list no dates, but article URLs end in /tYYYYMMDD_<id>.shtml.
function linkDate(url: URL) {
    const match = /\/t(\d{4})(\d{2})(\d{2})_/.exec(url.pathname);
    return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
}

function hasContent(body: Cheerio<AnyNode>) {
    return /\S/.test(body.text()) || body.find('img[src], video[src], audio[src], source[src], iframe[src]').length > 0;
}

function selectArticle($: CheerioAPI, link: string) {
    const body = $('#fontzoom');
    body.find('script, style').remove();
    // Conference pages mark each article with one or more headings followed by a date.
    const sections = body.find('h2 + .time');
    if (sections.length === 0) {
        return body;
    }
    if (sections.length === 1) {
        sections.prevUntil(':not(h2)').remove();
        sections.remove();
        return body;
    }

    const fragment = new URL(link).hash;
    if (fragment === '#allContent') {
        sections.remove();
        return body;
    }
    const page = Number(/^#([1-9]\d*)$/.exec(fragment || '#1')?.[1]);
    if (!page || page > sections.length) {
        throw new Error(`Invalid conference page number: ${link}`);
    }
    const content = sections.eq(page - 1).nextUntil('h2');
    const article = $('<div>').append(content);
    if (!fragment && hasContent(article)) {
        const links = sections
            .slice(1)
            .toArray()
            .map((element, index) => {
                const headings = $(element).prevUntil(':not(h2)').toArray().toReversed();
                const title = $(headings).text();
                const url = new URL(`#${index + 2}`, link);
                return (
                    <li>
                        <a href={url.href}>{/\S/.test(title) ? title : `第 ${index + 2} 页`}</a>
                    </li>
                );
            });
        article.append(renderToString(<ul>{links}</ul>));
    }
    return article;
}

function getArticle(category: string, link: string) {
    return cache.tryGet(`spp:${category}:${link}`, async () => {
        const response = await ofetch(link, { redirect: 'error' });
        const $ = load(response);
        const body = selectArticle($, link);
        if (!hasContent(body)) {
            throw new Error(`Article content was not found: ${link}`);
        }
        const metadata = $('.detail_extend1').text();
        const [byline, source] = metadata.split(/来源[：:]/, 2);
        return {
            description: body.html(),
            author: byline.split(/作者[：:]/, 2)[1]?.trim() || source?.trim(),
            date: articleDate(metadata),
        };
    });
}

export async function getColumn(category: string) {
    const link = `https://www.spp.gov.cn/spp/${category}/index.shtml`;
    const response = await ofetch(link, { redirect: 'error' });
    const $ = load(response);
    const column = $('title').text().split('_', 1)[0];
    const entries = $('.commonList_con > ul:not(.ul_list), .commonList_con > ul.ul_list.active, .list_photo > dl')
        .find('li > a[href], dd > a[href]')
        .toArray()
        .map((element) => {
            const anchor = $(element);
            const url = new URL(anchor.attr('href')!, link);
            if (url.origin !== 'https://www.spp.gov.cn' || url.username || url.password) {
                throw new Error(`Unexpected SPP article URL: ${url.href}`);
            }
            return {
                code: category,
                title: anchor.find('.title').text() || anchor.text(),
                link: url.href,
                date: articleDate(anchor.find('.data').text() || anchor.siblings('span').text()) ?? linkDate(url),
            };
        });
    if (!entries.length) {
        throw new Error(`No articles found in SPP column: ${link}`);
    }
    return { column, link, entries };
}

export function getArticles(ctx: Context, entries: Awaited<ReturnType<typeof getColumn>>['entries'], limit?: number) {
    let candidates = entries.slice(0, limit);
    if (limit && ctx.req.query('sorted') !== 'false') {
        // Undated list entries need their detail date before the global limit is applied.
        const dated = entries.filter((entry) => entry.date).toSorted((a, b) => b.date!.localeCompare(a.date!));
        candidates = [...dated.slice(0, limit), ...entries.filter((entry) => !entry.date)];
    }
    return pMap(
        candidates,
        async ({ code, title, link: url, date }) => {
            const detail = await getArticle(code, url);
            const published = date || detail.date;
            return {
                title,
                link: url,
                guid: url,
                id: url,
                pubDate: published ? parseDate(published, 8) : undefined,
                author: detail.author,
                description: detail.description,
            };
        },
        { concurrency: 3 }
    );
}

async function handler(ctx: Context) {
    const category = ctx.req.param('category');
    if (!category || !/^[a-z][a-z0-9_]{0,63}$/.test(category)) {
        throw new InvalidParameterError('Use a single SPP column code, e.g. /gov/spp/gjybs.');
    }
    const { column, link, entries } = await getColumn(category);
    return { title: `最高人民检察院 - ${column}`, link, item: await getArticles(ctx, entries, getRouteLimit(ctx)) };
}
