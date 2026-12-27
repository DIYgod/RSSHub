import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const BASE_URL = 'https://www.moj.go.jp';
const NEWSLIST_BASE_URL = `${BASE_URL}/isa/publications/newslist`;

const CATEGORY_CONFIG = {
    all: { file: 'index.html', label: '更新情報' },
    procedures: { file: 'list-procedures.html', label: '制度・手続案内' },
    support: { file: 'list-support.html', label: '在留支援' },
    press: { file: 'list-press.html', label: '報道・公表資料' },
    supply: { file: 'list-supply.html', label: '調達・採用情報' },
    other: { file: 'other.html', label: 'その他' },
} as const satisfies Record<string, { file: string; label: string }>;

const normalizeUrl = (href: string | undefined, baseUrl: string): string | undefined => {
    if (!href) {
        return undefined;
    }
    try {
        const url = new URL(href, baseUrl);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
    } catch {
        return undefined;
    }
};

const isPdfUrl = (url: string): boolean => {
    try {
        return new URL(url).pathname.toLowerCase().endsWith('.pdf');
    } catch {
        return false;
    }
};

const buildDescription = (html: string, pageUrl: string): string => {
    const $ = load(html);
    const $content = $('.contentsArea .inner');
    if ($content.length === 0) {
        return '';
    }

    $content.find('h1.titlePage').remove();
    $content.find('script, style').remove();
    $content.find('a').each((_, a) => {
        const $a = $(a);
        const normalized = normalizeUrl($a.attr('href'), pageUrl);
        if (!normalized) {
            $a.replaceWith($a.text());
            return;
        }
        $a.attr('href', normalized);
        $a.removeAttr('target').removeAttr('rel').removeAttr('id').removeAttr('aria-label').removeAttr('title');
    });
    $content.find('img').each((_, img) => {
        const $img = $(img);
        const normalized = normalizeUrl($img.attr('src'), pageUrl);
        if (!normalized) {
            $img.remove();
            return;
        }
        $img.attr('src', normalized);
    });
    $content.find('[class]').removeAttr('class');
    $content.find('[data-teams]').removeAttr('data-teams');

    return $content.html()?.trim() ?? '';
};

const handler = async (ctx: Context): Promise<Data> => {
    const category = ctx.req.param('category') ?? 'all';
    if (!Object.hasOwn(CATEGORY_CONFIG, category)) {
        throw new Error(`Invalid category "${category}". Expected one of: ${Object.keys(CATEGORY_CONFIG).join(', ')}.`);
    }
    const categoryInfo = CATEGORY_CONFIG[category as keyof typeof CATEGORY_CONFIG];
    const listUrl = `${NEWSLIST_BASE_URL}/${categoryInfo.file}`;

    const html = await ofetch<string>(listUrl);
    const $ = load(html);
    const limit = getRouteLimit(ctx);

    const seenLinks = new Set<string>();
    const list: DataItem[] = $('ul.dateList02 > li')
        .toArray()
        .map((li) => {
            const $li = $(li);
            const $link = $li.find('.txt a').first();
            const title = $link.text();
            const link = normalizeUrl($link.attr('href'), listUrl);
            const dateText = $li.find('.date').text().trim();
            const pubDate = dateText ? parseDate(dateText, 'YYYY年M月D日', 9) : undefined;
            const rawCat = $li.find('.cat').text().trim();
            // Skip occasional unrendered CMS template placeholder like "$Info.articleType"
            const itemCategory = rawCat && !rawCat.startsWith('$') ? [rawCat] : undefined;

            return {
                title,
                link,
                pubDate,
                category: itemCategory,
            };
        })
        .filter((item) => {
            if (!item.title || !item.link || seenLinks.has(item.link)) {
                return false;
            }
            seenLinks.add(item.link);
            return true;
        })
        .slice(0, limit);

    const items = await pMap(
        list,
        (item) => {
            const itemLink = item.link!;
            if (isPdfUrl(itemLink)) {
                return {
                    ...item,
                    description: `<a href="${itemLink}">PDF</a>`,
                };
            }
            return cache.tryGet(itemLink, async () => {
                const detailHtml = await ofetch<string>(itemLink);
                return {
                    ...item,
                    description: buildDescription(detailHtml, itemLink),
                };
            });
        },
        { concurrency: 5 }
    );

    const titleSuffix = category === 'all' ? '' : ` - ${categoryInfo.label}`;

    return {
        title: `出入国在留管理庁 更新情報${titleSuffix}`,
        link: listUrl,
        language: 'ja',
        item: items,
    };
};

export const route: Route = {
    path: '/isa/news/:category?',
    categories: ['government'],
    example: '/moj/isa/news',
    parameters: {
        category: {
            description: 'Category',
            default: 'all',
            options: [
                { value: 'all', label: '更新情報（すべて）' },
                { value: 'procedures', label: '制度・手続案内' },
                { value: 'support', label: '在留支援' },
                { value: 'press', label: '報道・公表資料' },
                { value: 'supply', label: '調達・採用情報' },
                { value: 'other', label: 'その他' },
            ],
        },
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.moj.go.jp/isa/publications/newslist/index.html', 'www.moj.go.jp/isa/publications/newslist/', 'www.moj.go.jp/isa/'],
            target: '/isa/news',
        },
    ],
    name: '出入国在留管理庁 更新情報',
    maintainers: ['Misaka13514'],
    url: 'www.moj.go.jp/isa/publications/newslist/index.html',
    handler,
};
