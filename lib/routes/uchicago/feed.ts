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
    abstract?: string;
};
type OpenAlexWork = { doi?: string; title?: string; abstract_inverted_index?: Record<string, number[]> };

const titleKey = (value: string) =>
    load(value, undefined, false)
        .text()
        .normalize('NFKD')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]/gu, '');

const limit = createHostRateLimiter();
const crossrefUrl = 'https://api.crossref.org/works';
let pending = Promise.resolve();

// Serialize Crossref cache misses across concurrent Chicago requests.
async function crossref(dois: string[]) {
    const previous = pending;
    const { promise, resolve } = Promise.withResolvers<void>();
    pending = promise;
    await previous;
    try {
        await limit(crossrefUrl, { 'api.crossref.org': { points: 1, duration: 1 } });
        const { message } = await ofetch<{ message: { items: Work[] } }>(crossrefUrl, {
            query: { filter: dois.map((doi) => `doi:${doi}`).join(','), select: 'DOI,title,author,abstract', rows: dois.length },
            timeout: 8000,
            retry: 0,
        });
        return message.items;
    } finally {
        resolve();
    }
}

function abstract(text: string) {
    const value = text
        .replaceAll(/\s+/g, ' ')
        .replace(/^\s*abstract\b[:.\s]*/i, '')
        .trim();
    return value && !/(?:\.{3}|…)$/.test(value) ? escapeText(value) : undefined;
}

async function addMetadata(items: Article[]) {
    // The RDF creator field runs author names and affiliations together.
    // Only use structured names from a matching DOI and title.
    const dois = items.map((item) => item.doi).toSorted();
    try {
        const works = await cache.tryGet(`uchicago:crossref:${dois.join(',')}`, () => crossref(dois));
        for (const item of items) {
            const work = works.find((w) => w.DOI.toLowerCase() === item.doi);
            if (!work?.title?.[0] || titleKey(work.title[0]) !== titleKey(item.title)) {
                continue;
            }
            item.author = work.author?.map(({ name, given, family, suffix }) => ({ name: name || [given, family, suffix].filter(Boolean).join(' ') })).filter(({ name }) => name);
            if (work.abstract) {
                item.description = abstract(load(work.abstract.replaceAll(/<\/(?:jats:)?(?:title|p)>/gi, ' '), undefined, false).text());
            }
        }
    } catch {
        logger.warn('Crossref unavailable for Chicago, keeping the publisher entries');
    }

    const missing = items.filter((item) => !item.description && item.author?.length);
    if (!missing.length) {
        return;
    }
    const ids = missing.map((item) => item.doi).toSorted();
    try {
        const works = await cache.tryGet(`uchicago:openalex:${ids.join(',')}`, () =>
            ofetch<{ results: OpenAlexWork[] }>('https://api.openalex.org/works', {
                query: { filter: `doi:${ids.join('|')}`, select: 'doi,title,abstract_inverted_index', per_page: ids.length },
                timeout: 8000,
                retry: 0,
            })
        );
        for (const item of missing) {
            const work = works.results.find((w) => w.doi?.toLowerCase() === `https://doi.org/${item.doi}`);
            if (!work?.abstract_inverted_index || !work.title || titleKey(work.title) !== titleKey(item.title)) {
                continue;
            }
            const words = Object.entries(work.abstract_inverted_index)
                .flatMap(([word, positions]) => positions.map((position) => ({ word, position })))
                .toSorted((a, b) => a.position - b.position)
                .map(({ word }) => word);
            item.description = abstract(words.join(' '));
        }
    } catch {
        logger.warn('OpenAlex unavailable for Chicago, keeping the issue metadata');
    }
}

export async function publisherIssue(journal: string, link: string) {
    const xml = await ofetch('https://www.journals.uchicago.edu/action/showFeed', { query: { type: 'etoc', feed: 'rss', jc: journal }, responseType: 'text', retry: 0 });
    const feed = await parser.parseString(xml);
    const articles = new Map<string, Article>();
    for (const entry of feed.items) {
        if (!entry.title || !entry.link || !URL.canParse(entry.link)) {
            continue;
        }
        const url = new URL(entry.link);
        const doi = url.pathname.match(/^\/doi\/(?:(?:abs|full)\/)?(10\.\d{4,9}\/[^\s,|]+)$/i)?.[1].toLowerCase();
        if (!doi || url.origin !== 'https://www.journals.uchicago.edu' || url.username || url.password) {
            continue;
        }
        url.search = '';
        url.hash = '';
        const date = entry.isoDate ?? entry.pubDate;
        articles.set(doi, { title: entry.title.replaceAll(/\s+/g, ' '), link: url.href, doi, pubDate: date ? parseDate(date) : undefined });
    }
    if (!feed.title || !articles.size) {
        throw new Error('No usable Chicago issue feed. Check the journal abbreviation.');
    }

    const items = articles.values().toArray();
    const batchSize = 20;
    const batches = Array.from({ length: Math.ceil(items.length / batchSize) }, (_, i) => items.slice(i * batchSize, (i + 1) * batchSize));
    await pMap(batches, addMetadata, { concurrency: 1 });
    return {
        title: feed.title.replace(/^The University of Chicago Press: /, '').replace(/: Table of Contents$/, ''),
        link,
        language: 'en' as const,
        item: items,
    };
}
