import { load } from 'cheerio';
import { escapeText } from 'entities';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import { createHostRateLimiter } from '@/utils/host-rate-limit';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/current/:journal',
    categories: ['journal'],
    example: '/sagepub/current/enj',
    parameters: { journal: 'Journal code from the Sage journal URL, e.g. enj for The Energy Journal.' },
    features: { requireConfig: false, requirePuppeteer: false, antiCrawler: false, supportBT: false, supportPodcast: false, supportScihub: false },
    radar: [{ source: ['journals.sagepub.com/toc/:journal/current'], target: '/current/:journal' }],
    name: 'Current Issue',
    description: 'Uses the publisher’s table of contents, which can include online-first articles. Byline data comes from Crossref when available. Truncated previews are omitted.',
    maintainers: ['skymagician'],
    handler,
};

type Article = DataItem & { doi: string };
type Work = {
    DOI: string;
    title?: string[];
    author?: Array<{ name?: string; given?: string; family?: string; suffix?: string }>;
};

const titleKey = (value: string) =>
    load(value, undefined, false)
        .text()
        .normalize('NFKD')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]/gu, '');

const limit = createHostRateLimiter();
const crossrefUrl = 'https://api.crossref.org/works';
let pending = Promise.resolve();

// Serialize Crossref cache misses across concurrent Sage requests.
async function crossref(dois: string[]) {
    const previous = pending;
    const { promise, resolve } = Promise.withResolvers<void>();
    pending = promise;
    await previous;
    try {
        await limit(crossrefUrl, { 'api.crossref.org': { points: 1, duration: 1 } });
        const { message } = await ofetch<{ message: { items: Work[] } }>(crossrefUrl, {
            query: { filter: dois.map((doi) => `doi:${doi}`).join(','), select: 'DOI,title,author', rows: dois.length },
            timeout: 8000,
            retry: 0,
        });
        return message.items;
    } finally {
        resolve();
    }
}

async function addAuthors(items: Article[]) {
    // Sage bylines can include affiliations or omit the boundary between names.
    const dois = items.map((item) => item.doi).toSorted();
    try {
        const works = await cache.tryGet(`sagepub:authors:${dois.join(',')}`, () => crossref(dois));
        for (const item of items) {
            const work = works.find((w) => w.DOI.toLowerCase() === item.doi);
            const registered = work?.title?.[0] && titleKey(work.title[0]);
            const title = titleKey(item.title);
            // A book review's registered title may append the full citation.
            const review = /^book review:/i.test(item.title) && title.length > 38 && registered?.startsWith(title);
            if (!work || !title || (registered !== title && !review)) {
                continue;
            }
            item.author = work.author
                ?.map(({ name, given, family, suffix }, _, authors) => {
                    if (!name && given && family && !suffix && (given.includes('(') || (authors.length > 1 && family.includes(' ')))) {
                        return { name: `${family}, ${given}` };
                    }
                    return { name: name || [given, family, suffix].filter(Boolean).join(' ') };
                })
                .filter(({ name }) => name);
        }
    } catch {
        logger.warn('Crossref unavailable for Sage, keeping the publisher entries');
    }
}

const base = 'https://journals.sagepub.com';

function articleText(content?: string) {
    // The first line is a citation. Most feeds follow it with a clipped preview.
    const body = content
        ?.split(/<br\s*\/?>/i)
        .slice(1)
        .join(' ');
    if (!body) {
        return;
    }
    const text = load(body, undefined, false).text().trim();
    return text && !/(?:\.{3}|…)$/.test(text) ? escapeText(text) : undefined;
}

async function handler(ctx) {
    const journal = ctx.req.param('journal');
    if (!/^[\w-]+$/.test(journal)) {
        throw new InvalidParameterError('Use a Sage journal code such as enj.');
    }
    const xml = await ofetch(`${base}/action/showFeed`, { query: { type: 'etoc', feed: 'rss', jc: journal }, responseType: 'text', retry: 0 });
    const feed = await parser.parseString(xml);
    const articles = new Map<string, Article>();
    for (const entry of feed.items) {
        if (!entry.title || !entry.link || !URL.canParse(entry.link)) {
            continue;
        }
        const url = new URL(entry.link);
        const doi = url.pathname.match(/^\/doi\/(?:(?:abs|full)\/)?(10\.\d{4,9}\/[^\s,|]+)$/i)?.[1].toLowerCase();
        if (!doi || url.origin !== base || url.username || url.password) {
            continue;
        }
        url.search = '';
        url.hash = '';
        const date = entry.isoDate ?? entry.pubDate;
        articles.set(doi, { title: entry.title.replaceAll(/\s+/g, ' '), link: url.href, doi, pubDate: date ? parseDate(date) : undefined, description: articleText(entry.content) });
    }
    if (!feed.title || !articles.size) {
        throw new Error('No usable Sage articles. Check the journal code.');
    }
    const items = articles.values().toArray();
    const batchSize = 20;
    const batches = Array.from({ length: Math.ceil(items.length / batchSize) }, (_, i) => items.slice(i * batchSize, (i + 1) * batchSize));
    await pMap(batches, addAuthors, { concurrency: 1 });
    return {
        title: feed.title.replace(/^SAGE Publications(?:,? Inc\.?)?:\s*/i, '').replace(/: Table of Contents$/i, ''),
        link: `${base}/toc/${journal}/current`,
        language: 'en' as const,
        item: items,
    };
}
