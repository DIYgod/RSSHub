import { load } from 'cheerio';
import { escapeText } from 'entities';
import pMap from 'p-map';

import type { DataItem } from '@/types';
import cache from '@/utils/cache';
import { createHostRateLimiter } from '@/utils/host-rate-limit';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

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

// Serialize Crossref cache misses across concurrent Oxford requests.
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
    // Oxford’s current-issue RSS omits bylines. Verify both identifiers before adding names.
    const dois = items.map((item) => item.doi).toSorted();
    try {
        const works = await cache.tryGet(`oup:authors:${dois.join(',')}`, () => crossref(dois));
        for (const item of items) {
            const work = works.find((w) => w.DOI.toLowerCase() === item.doi);
            if (!work?.title?.[0] || titleKey(work.title[0]) !== titleKey(item.title)) {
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
        logger.warn('Crossref unavailable for Oxford, keeping the publisher entries');
    }
}

export async function currentIssueFeed(feedId: string, link: string) {
    const issue = new URL(link);
    const xml = await ofetch(`${issue.origin}/rss/site_${feedId}.xml`, { responseType: 'text', retry: 0 });
    const feed = await parser.parseString(xml);
    const articles = new Map<string, DataItem>();
    for (const entry of feed.items) {
        if (!entry.title || !entry.link || !URL.canParse(entry.link)) {
            continue;
        }
        const url = new URL(entry.link);
        if (url.origin !== issue.origin || url.username || url.password) {
            continue;
        }
        url.searchParams.delete('rss');
        url.hash = '';
        const doi = entry.guid?.match(/^https?:\/\/doi\.org\/(10\.\d{4,9}\/[^\s,|?#]+)$/i)?.[1].toLowerCase();
        const date = entry.isoDate ?? entry.pubDate;
        const text = entry.contentSnippet?.replace(/^abstract\b\s*/i, '').trim();
        articles.set(url.href, { title: entry.title, link: url.href, doi, pubDate: date ? parseDate(date) : undefined, description: text ? escapeText(text) : undefined });
    }
    if (!feed.title || !articles.size) {
        throw new Error('Oxford Academic returned no usable current issue articles.');
    }
    const items = articles.values().toArray();
    const papers = items.filter((item): item is Article => Boolean(item.doi));
    const batchSize = 20;
    const batches = Array.from({ length: Math.ceil(papers.length / batchSize) }, (_, i) => papers.slice(i * batchSize, (i + 1) * batchSize));
    await pMap(batches, addAuthors, { concurrency: 1 });
    return { title: feed.title, link, language: 'en' as const, item: items };
}
