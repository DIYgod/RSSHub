import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import { renderYoutube } from '@/routes/youtube/utils';
import type { Data, Language, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const DEFAULT_LANG = 'en';

const SUPPORTED_LANGUAGES = new Map<string, Language>([
    ['en', 'en'],
    ['ar', 'other'],
    ['bn', 'other'],
    ['de', 'de'],
    ['es-419', 'es'],
    ['es', 'es'],
    ['fa', 'other'],
    ['fr', 'fr'],
    ['he', 'other'],
    ['hi', 'hi'],
    ['id', 'id'],
    ['it', 'it'],
    ['ja', 'ja'],
    ['ko', 'ko'],
    ['nl', 'nl'],
    ['pl', 'pl'],
    ['pt-br', 'pt-br'],
    ['ru', 'ru'],
    ['th', 'th'],
    ['tr', 'tr'],
    ['vi', 'vi'],
    ['zh-cn', 'zh-CN'],
    ['zh-tw', 'zh-TW'],
]);
const SUPPORTED_LANG_LIST = SUPPORTED_LANGUAGES.keys().toArray().join(', ');

async function handler(ctx: Context): Promise<Data> {
    const lang = (ctx.req.param('lang') ?? DEFAULT_LANG).toLowerCase().replaceAll('_', '-');
    const language = SUPPORTED_LANGUAGES.get(lang);
    if (!language) {
        throw new InvalidParameterError(`Invalid language parameter. Supported codes: ${SUPPORTED_LANG_LIST}`);
    }
    const hl = lang === 'es' ? 'es-419' : lang;

    const limit = Math.min(getRouteLimit(ctx, 20), 100);
    const response = await ofetch(`https://developer.chrome.com/_d/dynamic_content?hl=${hl}`, {
        method: 'POST',
        headers: {
            'content-type': 'text/plain;charset=UTF-8',
            'x-requested-with': 'XMLHttpRequest',
        },
        body: JSON.stringify([null, null, null, 'type:blog', null, null, null, null, limit, null, null, null, 2]),
        responseType: 'text',
    });
    const [rows] = JSON.parse(response.replace(/^\)\]\}'\s*/, '')) as [unknown[][]];

    const items = await pMap(
        rows,
        (row) => {
            const thumbnail = row[3] as string | null;
            const [epoch] = row[5] as [number];
            const link = row[6] as string;

            return cache.tryGet(`chrome:blog:${hl}:${link}:${epoch}`, async () => {
                const html = await ofetch(link, { publicOnly: true });
                const $ = load(html);
                const $body = $('.devsite-article-body');

                const authors = $body
                    .find('.dcc-author, .wd-author')
                    .toArray()
                    .map((el) => $(el).find('> div > span').first().text().replaceAll(/\s+/g, ' ').trim());
                const pubdates = $body.find('.wd-pubdates').text();
                const enDates = pubdates
                    .matchAll(/(?:Published|Last updated):\s*([a-z]+\s+\d{1,2},\s+\d{4})/gi)
                    .toArray()
                    .map((match) => parseDate(match[1], 'MMMM D, YYYY', 'America/Los_Angeles'));
                const cjkDates = pubdates
                    .matchAll(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g)
                    .toArray()
                    .map((match) => parseDate(`${match[1]}-${match[2]}-${match[3]}`, 'YYYY-M-D', 'America/Los_Angeles'));
                const [published, updated] = enDates.length > 0 ? enDates : cjkDates;

                $body.find('style, .dcc-authors, .wd-pubdates').remove();
                let $first = $body.children().first();
                while ($first.is('p') && !$first.text().trim() && $first.find('img').length === 0) {
                    $first.remove();
                    $first = $body.children().first();
                }
                for (const el of $body.find('devsite-video').toArray()) {
                    $(el).replaceWith(renderYoutube(true, $(el).attr('video-id')));
                }
                for (const el of $body.find('devsite-code, devsite-selector').toArray()) {
                    $(el).replaceWith($(el).contents());
                }
                for (const el of $body.find('video > figcaption').toArray()) {
                    $(el).parent().after(el);
                }

                const image = $body.find('img').attr('src');
                const apiDate = parseDate(epoch, 'X');
                const apiAuthors = ((row[16] as string[] | null) ?? []).flatMap((author) => author.split(',')).map((author) => author.trim());
                const itemAuthors = authors.length > 0 ? authors : apiAuthors;
                const category = (row[23] as string[]).filter((tag) => tag !== 'docType-Blog' && tag !== 'product-Chrome').map((tag) => tag.replace(/^(?:category|product|language)-/, ''));

                return {
                    title: row[0] as string,
                    link,
                    description: $body.html()!.trim(),
                    pubDate: published ?? apiDate,
                    updated: updated ? apiDate : undefined,
                    author: itemAuthors.length > 0 ? itemAuthors.map((name) => ({ name })) : undefined,
                    category: category.length > 0 ? category : undefined,
                    guid: link,
                    image: image ? new URL(image, link).href : (thumbnail ?? $('meta[property="og:image"]').attr('content')),
                };
            });
        },
        { concurrency: 5 }
    );

    return {
        title: 'Blog - Chrome for Developers',
        description: 'News, updates, and technical deep dives from the Chrome for Developers team.',
        link: hl === DEFAULT_LANG ? 'https://developer.chrome.com/blog' : `https://developer.chrome.com/blog?hl=${hl}`,
        language,
        item: items,
    };
}

export const route: Route = {
    path: '/blog/:lang?',
    name: 'Blog',
    url: 'developer.chrome.com/blog',
    example: '/chrome/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    parameters: {
        lang: {
            description: `Language code (\`hl\` parameter on \`developer.chrome.com\`, supported: ${SUPPORTED_LANG_LIST})`,
            default: DEFAULT_LANG,
        },
    },
    description:
        'Full-text articles from the Chrome for Developers Blog (`developer.chrome.com/blog`), stripping DevSite inline CSS/author header chrome and converting `<devsite-video>` embeds into standard YouTube `<iframe>` players.',
    zh: {
        name: '博客',
        parameters: {
            lang: {
                description: `语言代码（对应 \`developer.chrome.com\` 的 \`hl\` 参数，支持：${SUPPORTED_LANG_LIST}）`,
                default: DEFAULT_LANG,
            },
        },
        description: '获取 Chrome for Developers 官方博客全文（基于最新动态接口，清理头部内联样式与作者卡片，并将 `<devsite-video>` 转换为标准 YouTube `<iframe>` 播放器），支持 `:lang?` 参数（默认英文 `en`）。',
    },
    radar: [
        {
            source: ['developer.chrome.com/blog', 'developer.chrome.com/blog/:slug'],
            target: '/blog/:lang?',
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    handler,
};
