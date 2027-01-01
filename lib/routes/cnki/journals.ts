import { load } from 'cheerio';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { sha256 } from '@/utils/hash';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

import { ProcessItem } from './utils';

const rootUrl = 'https://navi.cnki.net';

export const route: Route = {
    path: '/journals/:name',
    categories: ['journal'],
    example: '/cnki/journals/LKGP',
    parameters: { name: '期刊缩写，可以在网址中得到' },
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
            source: ['navi.cnki.net/knavi/journals/:name/detail'],
        },
    ],
    name: '期刊',
    maintainers: ['Fatpandac', 'Derekmini', 'pseudoyu'],
    handler,
};

type JournalItem = Awaited<ReturnType<typeof parser.parseString>>['items'][number];

function journalItem(item: JournalItem, code: string): DataItem[] {
    if (!item.title || !item.link || !URL.canParse(item.link)) {
        return [];
    }
    const url = new URL(item.link);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !(url.hostname === 'cnki.net' || url.hostname.endsWith('.cnki.net'))) {
        return [];
    }
    // CNKI separates authors with semicolons, including a trailing delimiter.
    // A comma can be part of an individual author's name.
    const byline = item.author ?? item.creator;
    const author =
        typeof byline === 'string'
            ? byline
                  .split(/[;；]/)
                  .map((name) => name.trim())
                  .filter(Boolean)
                  .map((name) => ({ name }))
            : byline;
    const date = item.pubDate ?? item.isoDate;
    const pubDate = date ? parseDate(date) : undefined;
    // The v parameter changes between requests. Keep it on the clickable link only.
    const id = url.searchParams.get('filename') || url.searchParams.get('articleid');
    const doi = url.searchParams.get('doi')?.match(/^10\.\d{4,9}\/[^\s?#]+$/)?.[0];
    const identity = doi || id || (url.searchParams.has('v') && pubDate ? sha256(JSON.stringify([item.title, author?.map(({ name }) => name), pubDate.toString()])) : undefined);
    return [{ title: item.title, description: item.content, link: item.link, author, pubDate, doi, guid: identity ? `cnki:${code}:${identity}` : undefined }];
}

async function journalRss(name: string, host: string, link: string, query: Record<string, string>): Promise<Data | undefined> {
    try {
        const xml = await ofetch(`https://${host}/knavi/rss/${name}`, { query, responseType: 'text', retry: 0, timeout: 8000 });
        const feed = await parser.parseString(xml);
        const items = feed.items.flatMap((item) => journalItem(item, name));
        if (feed.title && items.length) {
            return {
                title: feed.title,
                link,
                description: feed.description,
                language: feed.language || 'zh-CN',
                item: items,
            };
        }
    } catch {
        logger.warn(`CNKI RSS unavailable for ${name} on ${host}`);
    }
}

async function handler(ctx): Promise<Data> {
    const name = ctx.req.param('name').toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(name)) {
        throw new InvalidParameterError('Use the journal code from the CNKI journal URL.');
    }
    const journalUrl = `${rootUrl}/knavi/journals/${name}/detail`;
    // The domestic RSS host is not reachable from all regions. The international
    // site includes affiliations in the author field unless we request Chinese.
    const feed =
        (await journalRss(name, 'rss.cnki.net', journalUrl, { pcode: 'CJFD,CCJD' })) ??
        (await journalRss(name, 'oversea.cnki.net', `https://oversea.cnki.net/knavi/journals/${name}/detail?uniplatform=OVERSEA&language=CHS`, {
            pcode: 'CJFD,CCJD',
            uniplatform: 'OVERSEA',
            language: 'CHS',
        }));
    if (feed) {
        return feed;
    }

    const titleRes = await got.get(journalUrl);
    const title = load(titleRes.data)('head > title').text();

    const yearListUrl = `${rootUrl}/knavi/journals/${name}/yearList?pIdx=0`;

    const yearListRes = await got.get(yearListUrl);
    const $yearList = load(yearListRes.data);
    const code = $yearList('.yearissuepage').find('dl').first().find('dd').find('a').first().attr('value');
    const date = parseDate($yearList('.yearissuepage').find('dl').first().find('dd').find('a').first().attr('id')!.replace('yq', ''), 'YYYYMM');

    const yearIssueUrl = `${rootUrl}/knavi/journals/${name}/papers?yearIssue=${code}&pageIdx=0&pcode=CJFD,CCJD`;
    const response = await got.post(yearIssueUrl);

    const $ = load(response.data);
    const publications = $('dd');

    const list = publications.toArray().map((publication) => {
        const title = $(publication).find('a').first().text();
        const filename = $(publication).find('b').attr('id');
        const link = `https://cnki.net/kcms/detail/detail.aspx?filename=${filename}&dbcode=CJFD`;

        return {
            title,
            link,
            pubDate: date,
        };
    });

    const items = await Promise.all(list.map((item) => cache.tryGet(item.link, () => ProcessItem(item))));

    return {
        title,
        language: 'zh-CN',
        link: journalUrl,
        item: items,
    };
}
