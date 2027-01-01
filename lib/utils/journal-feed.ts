import { setTimeout as wait } from 'node:timers/promises';

import { load } from 'cheerio';
import { escapeText } from 'entities';
import pMap from 'p-map';

import type { Data, DataItem } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

type AcceptByline = (item: DataItem, title: string, registered: string) => boolean;

type JournalWork = {
    DOI: string;
    title?: string[];
    author?: Array<{ name?: string; given?: string; family?: string; suffix?: string }>;
    abstract?: string;
};

const plainText = (value: string) => load(value, undefined, false).text().replaceAll(/\s+/g, ' ').trim();
const titleKey = (value: string) =>
    plainText(value)
        .normalize('NFKD')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]/gu, '');

function workAuthors(work: JournalWork) {
    return work.author?.flatMap(({ given, family, suffix, name }, _, all) => {
        const full = name || [given, family, suffix].filter(Boolean).join(' ');
        if (!full) {
            return [];
        }
        // Preserve compound surnames and parenthesized given names in RSS readers.
        return [{ name: !name && given && family && !suffix && (given.includes('(') || (all.length > 1 && family.includes(' '))) ? `${family}, ${given}` : full }];
    });
}

function workAbstract(value?: string) {
    if (!value) {
        return;
    }
    const text = plainText(value.replaceAll(/<\/(?:jats:)?(?:title|p)>/gi, ' ')).replace(/^abstract\b[:.\s]*/i, '');
    if (text && !/(?:\.{3}|…)$/.test(text)) {
        return escapeText(text);
    }
}

// The anonymous Crossref pool allows one in-flight request. Serialize cache
// misses across requests so concurrent issue refreshes share the limit.
let pending = Promise.resolve();
let nextRequest = 0;
async function journalWorks(dois: string[]) {
    const previous = pending;
    const { promise, resolve } = Promise.withResolvers<void>();
    pending = promise;
    await previous;
    try {
        const delay = nextRequest - performance.now();
        if (delay > 0) {
            await wait(delay);
        }
        nextRequest = performance.now() + 1100;
        const data = await ofetch<{ message: { items: JournalWork[] } }>('https://api.crossref.org/works', {
            query: { filter: dois.map((doi) => `doi:${doi}`).join(','), select: 'DOI,title,author,abstract', rows: dois.length },
            timeout: 12000,
            retry: 1,
            retryDelay: 1500,
        });
        return data.message.items;
    } finally {
        resolve();
    }
}

async function workBatch(dois: string[]) {
    try {
        return await cache.tryGet(`journal:crossref:${dois.join(',')}`, () => journalWorks(dois));
    } catch {
        logger.warn(`Crossref metadata unavailable for ${dois.length} journal articles; retaining the publisher records`);
        return [];
    }
}

async function withMetadata(items: DataItem[], acceptByline?: AcceptByline) {
    const dois = [...new Set(items.flatMap((item) => item.doi?.toLowerCase() ?? []))].toSorted();
    const batches = Array.from({ length: Math.ceil(dois.length / 20) }, (_, i) => dois.slice(i * 20, i * 20 + 20));
    const works = (await pMap(batches, workBatch, { concurrency: 2 })).flat();
    const byDoi = new Map(works.filter((work) => work.DOI).map((work) => [work.DOI.toLowerCase(), work]));
    return items.map((item) => {
        const work = item.doi && byDoi.get(item.doi.toLowerCase());
        if (!work || !work.title?.[0]) {
            return item;
        }
        const title = titleKey(item.title);
        const registered = titleKey(work.title[0]);
        if (!title || title !== registered) {
            // Some publishers append a citation to a review title. Only allow
            // author metadata when the route verifies that specific format.
            if (title && acceptByline?.(item, title, registered)) {
                return { ...item, author: workAuthors(work) ?? item.author };
            }
            return item;
        }
        return { ...item, author: workAuthors(work) ?? item.author, description: item.description || workAbstract(work.abstract) };
    });
}

// Current-issue RSS and RDF supply article identities even when HTML is unavailable.
// RDF dc:creator fields on these sites concatenate names and institutional addresses.
export async function journalFeed(feedUrl: string, link: string, titlePrefix?: string, acceptByline?: AcceptByline): Promise<Data & { item: DataItem[] }> {
    const xml = await ofetch(feedUrl, { responseType: 'text', retry: 0 });
    const $ = load(xml, { xml: true });
    const channel = $('channel').first();
    const title = channel
        .children('title')
        .first()
        .text()
        .replace(/: Table of Contents$/i, '');
    if (!title) {
        throw new Error('Publisher did not return a journal feed.');
    }
    const site = new URL(link);
    const entries = new Map<string, DataItem>();
    for (const node of $('item').toArray()) {
        const row = $(node);
        const href = row.children('link').first().text().trim();
        const itemTitle = row.children('title').first().text().trim();
        if (!itemTitle || !href || !URL.canParse(href, link)) {
            continue;
        }
        const url = new URL(href, link);
        if (url.hostname !== site.hostname || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) {
            continue;
        }
        url.protocol = 'https:';
        url.search = '';
        url.hash = '';
        const declared = row
            .children(String.raw`prism\:doi, dc\:identifier`)
            .first()
            .text()
            .trim()
            .replace(/^doi:\s*/i, '')
            .toLowerCase();
        const linked = url.pathname.match(/^\/doi\/(?:(?:abs|full)\/)?(10\..+)$/i)?.[1]?.toLowerCase();
        if (linked && declared && linked !== declared) {
            continue;
        }
        const doi = declared || linked;
        const date = row
            .children(String.raw`pubDate, dc\:date`)
            .first()
            .text();
        const description = row.children('description').first().text();
        const abstract = />\s*Abstract\s*</i.test(description) ? workAbstract(description) : undefined;
        entries.set(url.href, {
            title: itemTitle,
            link: url.href,
            doi: doi && /^10\.\d{4,9}\/[^\s,|?#]+$/.test(doi) ? doi : undefined,
            pubDate: date ? parseDate(date) : undefined,
            description: abstract,
        });
    }
    if (!entries.size) {
        throw new Error('The journal feed contains no valid articles.');
    }
    return { title: titlePrefix ? title.replace(titlePrefix, '') : title, link, language: 'en', item: await withMetadata(entries.values().toArray(), acceptByline) };
}
