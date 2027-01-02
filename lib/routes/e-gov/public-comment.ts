import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const BASE_URL = 'https://public-comment.e-gov.go.jp';
const LIST_URL = `${BASE_URL}/pcm/list`;

const MODE_CONFIG = {
    '0': { label: '意見募集案件', sortItem: '0', dateLabel: '案の公示日' },
    '1': { label: '結果公示案件', sortItem: '1', dateLabel: '結果の公示日' },
    '2': { label: '過去案件', sortItem: '1', dateLabel: '結果の公示日' },
} as const satisfies Record<string, { label: string; sortItem: string; dateLabel: string }>;

const DETAIL_ACTION_PATTERN = /formDetail['"]\]\.action='([^']+)'/;

const extractDetailPath = (onclick: string | undefined): string | undefined => {
    if (!onclick) {
        return undefined;
    }
    return DETAIL_ACTION_PATTERN.exec(onclick)?.[1];
};

const findSelectedOptionLabel = ($: CheerioAPI, selectId: string, value: string): string => {
    const matched = $(`#${selectId} option`)
        .toArray()
        .find((el) => $(el).attr('value') === value);
    return matched
        ? $(matched)
              .text()
              .replace(/\s*\(\d+\)\s*$/, '')
              .trim()
        : '';
};

const buildDescription = (html: string, omitLabels: Set<string>): string => {
    const $ = load(html);
    const rows: string[] = [];

    $('.egovui-detail-lists tr').each((_, tr) => {
        const $tr = $(tr);
        const th = $tr.find('th').text().replaceAll(/\s+/g, ' ').trim();
        if (!th || omitLabels.has(th)) {
            return;
        }

        const $td = $tr.find('td');
        // Keep only http(s) links and remove inline event handlers
        $td.find('a').each((_, a) => {
            const $a = $(a);
            const href = $a.attr('href');
            if (!href) {
                $a.replaceWith($a.text());
                return;
            }
            let url: URL;
            try {
                url = new URL(href, BASE_URL);
            } catch {
                $a.replaceWith($a.text());
                return;
            }
            if (url.protocol !== 'http:' && url.protocol !== 'https:') {
                $a.replaceWith($a.text());
                return;
            }
            $a.attr('href', url.href);
            $a.removeAttr('onclick').removeAttr('id').removeAttr('data-value').removeAttr('data-type').removeAttr('target');
        });
        $td.find('[onclick]').removeAttr('onclick');
        $td.find('[class]').removeAttr('class');

        const textContent = $td.text().replaceAll(/\s+/g, '').replaceAll('-', '').trim();
        if (!textContent && $td.find('a').length === 0) {
            return;
        }

        rows.push(`<tr><th>${th}</th><td>${$td.html()?.trim() ?? ''}</td></tr>`);
    });

    return rows.length > 0 ? `<table><tbody>${rows.join('')}</tbody></table>` : '';
};

const handler = async (ctx: Context): Promise<Data> => {
    const mode = ctx.req.param('mode') ?? '0';
    if (!Object.hasOwn(MODE_CONFIG, mode)) {
        throw new Error(`Invalid mode "${mode}". Expected one of: 0 (意見募集案件), 1 (結果公示案件), 2 (過去案件).`);
    }
    const modeInfo = MODE_CONFIG[mode as keyof typeof MODE_CONFIG];

    const routeParams = new URLSearchParams(ctx.req.param('routeParams'));
    const husho = routeParams.get('husho') ?? '';
    const bunya = routeParams.get('bunya') ?? '';
    const keyword = routeParams.get('keyword') ?? '';
    const keywordOr = routeParams.get('keywordOr') === '1' ? '1' : '0';

    const form = new URLSearchParams({
        CLASSNAME: 'PCMMSTLIST',
        Page: '1',
        LastPage: '1',
        Mode: mode,
        Type: '0',
        Bunya: bunya,
        Husho: husho,
        rdoSEARCH4: '',
        bMode: mode,
        button: 'search',
        sortItem: modeInfo.sortItem,
        sortButton: '1',
        ids: '',
        ide: '',
        rds: '',
        rde: '',
        dspcnt: '20',
        focusPos: 'search',
        keyword,
        keywordOr,
    });

    // Send as string without a charset parameter: the upstream servlet corrupts
    // UTF-8 Japanese keywords when fetch appends `;charset=UTF-8` for URLSearchParams.
    const html = await ofetch<string>(LIST_URL, {
        method: 'POST',
        headers: {
            'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
    });

    const $ = load(html);
    const limit = getRouteLimit(ctx);

    const seenLinks = new Set<string>();
    const list: DataItem[] = $('.egovui-list-comment-list > li')
        .toArray()
        .map((li) => {
            const $li = $(li);
            const detailPath = extractDetailPath($li.find('.egovui-link-area-cursor').attr('onclick'));
            const link = detailPath ? new URL(detailPath, BASE_URL).href : undefined;
            const title = $li.find('h2.egovui-title-finer a').text();
            const categoryText = $li.find('.egovui-list-tags .egovui-badge').text().trim();

            const details = new Map<string, string>();
            $li.find('.egovui-comment-detail').each((_, detail) => {
                const $detail = $(detail);
                const label = $detail.find('span').first().text().trim();
                $detail.children('span').first().remove();
                const value = $detail.text().replaceAll(/\s+/g, ' ').trim();
                if (label && value) {
                    details.set(label, value);
                }
            });

            const dateText = details.get(modeInfo.dateLabel) ?? details.get('案の公示日');
            const pubDate = dateText ? parseDate(dateText, 'YYYY年M月D日', 9) : undefined;
            const author = details.get('所管省庁');

            return {
                title,
                link,
                pubDate,
                author,
                category: categoryText ? [categoryText] : undefined,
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

    const omitLabels = new Set(['カテゴリー', modeInfo.dateLabel]);

    const items = await pMap(
        list,
        (item) =>
            cache.tryGet(item.link!, async () => {
                const detailHtml = await ofetch<string>(item.link!);
                item.description = buildDescription(detailHtml, omitLabels);
                return item;
            }),
        { concurrency: 5 }
    );

    const filterLabels: string[] = [];
    if (husho) {
        const selected = findSelectedOptionLabel($, 'hushoList', husho);
        if (selected) {
            filterLabels.push(selected);
        }
    }
    if (bunya) {
        const selected = findSelectedOptionLabel($, 'bunyaList', bunya);
        if (selected) {
            filterLabels.push(selected);
        }
    }
    if (keyword) {
        filterLabels.push(keyword);
    }

    const suffix = filterLabels.length > 0 ? `（${filterLabels.join(' / ')}）` : '';

    return {
        title: `e-Gov パブリック・コメント - ${modeInfo.label}${suffix}`,
        link: LIST_URL,
        language: 'ja',
        item: items,
    };
};

export const route: Route = {
    path: '/public-comment/:mode?/:routeParams?',
    categories: ['government'],
    example: '/e-gov/public-comment/0/husho=0000000570',
    parameters: {
        mode: 'Listing mode: `0` for 意見募集案件 (default), `1` for 結果公示案件, `2` for 過去案件.',
        routeParams:
            'Optional search parameters as a URL query string: `husho` (府省/所管省庁 code), `bunya` (分野/カテゴリー code), `keyword` (キーワード), and `keywordOr` (`0` for AND [default], `1` for OR). Codes can be found in the search dropdowns on the list page.',
    },
    description: `Filter via the upstream search form using \`routeParams\`:

- Example: \`/e-gov/public-comment/0/husho=0000000570\` (出入国在留管理庁)
- Example: \`/e-gov/public-comment/0/keyword=空港\` (keyword search across all ministries)
- Example: \`/e-gov/public-comment/1\` (結果公示案件)
- Example: \`/e-gov/public-comment/0/husho=0000000016&bunya=0000000001\` (総務省 & IT 社会化推進)`,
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
            source: ['public-comment.e-gov.go.jp/pcm/list', 'public-comment.e-gov.go.jp/servlet/Public', 'public-comment.e-gov.go.jp/'],
            target: '/public-comment',
        },
    ],
    name: 'パブリック・コメント',
    maintainers: ['Misaka13514'],
    url: 'public-comment.e-gov.go.jp/pcm/list',
    handler,
};
