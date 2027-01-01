import { load } from 'cheerio';
import { decodeHTML, escapeText } from 'entities';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/publication/:issn',
    categories: ['journal'],
    example: '/sciencedirect/publication/00950696',
    parameters: { issn: 'Journal ISSN from the ScienceDirect RSS link, with or without the hyphen.' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [{ source: ['rss.sciencedirect.com/publication/science/:issn'], target: '/publication/:issn' }],
    name: 'Publication by ISSN',
    maintainers: ['skymagician'],
    description: 'Follows the publisher’s RSS selection, including articles available online. The feed retains ScienceDirect authors when Crossref metadata is unavailable. Abstracts are included when available from OpenAlex.',
    handler,
};

type CrossrefWork = {
    DOI: string;
    title?: string[];
    author?: Array<{ given?: string; family?: string; name?: string; suffix?: string }>;
    'alternative-id'?: string[];
    'published-online'?: { 'date-parts': number[][] };
};

type OpenAlexWork = {
    doi?: string;
    title?: string;
    abstract_inverted_index?: Record<string, number[]>;
};

function normalizedTitle(title = '') {
    return decodeHTML(title)
        .normalize('NFKD')
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}]/gu, '');
}

function abstractText(index: Record<string, number[]>) {
    const words = Object.entries(index).flatMap(([word, positions]) => positions.map((position) => ({ position, word })));
    words.sort((a, b) => a.position - b.position);
    if (words.some(({ position }, i) => position !== i)) {
        return;
    }
    const text = words
        .map(({ word }) => word)
        .join(' ')
        .replace(/^(?:abstract\b[:.\s]*|:\s+)/i, '');
    if (text && !/(?:\.\.\.|…)$/.test(text)) {
        return escapeText(text);
    }
}

// Resolve publisher item identifiers in small batches so no article page is needed.
async function enrich(batch: Array<[string, DataItem]>) {
    const items = new Map(batch);
    const identifiers = items.keys().toArray().toSorted();
    const crossref = await cache.tryGet(`sciencedirect:crossref:${identifiers.join(',')}`, () =>
        ofetch<{ message: { items: CrossrefWork[] } }>('https://api.crossref.org/works', {
            query: {
                filter: identifiers.map((pii) => `alternative-id:${pii}`).join(','),
                select: 'DOI,title,author,alternative-id,published-online',
                rows: identifiers.length + 5,
            },
            retry: 0,
            timeout: 8000,
        })
    );
    const byDoi = new Map<string, DataItem>();
    for (const work of crossref.message.items) {
        const pii = work['alternative-id']?.find((id) => items.has(id));
        const item = pii && items.get(pii);
        if (!item || !/^10\.\d{4,9}\/[^\s,|]+$/.test(work.DOI) || !work.title?.[0] || normalizedTitle(item.title) !== normalizedTitle(work.title[0])) {
            continue;
        }
        // A parenthesized given name can be read as an RSS email annotation.
        // Use the structured surname first in that case and for compound surnames.
        if (work.author?.length) {
            const authors = work.author.map(({ given, family, suffix, name }, _, all) => {
                if (!name && family && given && !suffix && (given.includes('(') || (all.length > 1 && family.includes(' ')))) {
                    return { name: `${family}, ${given}` };
                }
                return { name: name || [given, family, suffix].filter(Boolean).join(' ') };
            });
            if (authors.every(({ name }) => name)) {
                item.author = authors;
            }
        }
        const date = work['published-online']?.['date-parts']?.[0];
        if (!item.pubDate && date?.length === 3) {
            item.pubDate = parseDate(date.join('-'));
        }
        item.doi = work.DOI.toLowerCase();
        if (!item.description) {
            byDoi.set(item.doi, item);
        }
    }
    if (!byDoi.size) {
        return;
    }
    const dois = byDoi.keys().toArray().toSorted();
    const works = await cache.tryGet(`sciencedirect:openalex:${dois.join(',')}`, () =>
        ofetch<{ results: OpenAlexWork[] }>('https://api.openalex.org/works', {
            query: { filter: `doi:${dois.join('|')}`, select: 'doi,title,abstract_inverted_index', per_page: dois.length },
            retry: 0,
            timeout: 8000,
        })
    );
    for (const work of works.results) {
        const doi = work.doi?.toLowerCase().replace(/^https?:\/\/doi\.org\//, '');
        const item = doi && byDoi.get(doi);
        if (item && work.abstract_inverted_index && work.title && normalizedTitle(item.title) === normalizedTitle(work.title)) {
            item.description = abstractText(work.abstract_inverted_index);
        }
    }
}

async function handler(ctx) {
    const parameter = ctx.req.param('issn');
    if (!/^\d{4}-?\d{3}[\dX]$/i.test(parameter)) {
        throw new InvalidParameterError('Enter the ScienceDirect ISSN, e.g. 0095-0696.');
    }
    const issn = parameter.replace('-', '').toUpperCase();
    const xml = await ofetch(`https://rss.sciencedirect.com/publication/science/${issn}`, { responseType: 'text' });
    const feed = await parser.parseString(xml);
    if (!feed.title || !feed.link) {
        throw new Error('Missing ScienceDirect publication title or link. Check the ISSN.');
    }
    const items = new Map<string, DataItem>();
    for (const entry of feed.items) {
        const pii = entry.link?.match(/^https?:\/\/www\.sciencedirect\.com\/science\/article\/pii\/(S[\dX]{16})(?:[?#/]|$)/i)?.[1];
        if (!pii || !entry.title) {
            continue;
        }
        const $ = load(entry.content ?? '');
        const lines = $('p')
            .toArray()
            .map((element) => $(element).text().trim());
        const names = lines
            .find((line) => line.startsWith('Author(s):'))
            ?.slice('Author(s):'.length)
            .trim();
        const date = entry.pubDate ?? lines.find((line) => line.startsWith('Publication date:'))?.replace(/^Publication date:\s*(?:Available online )?/, '');
        const abstract = lines.find((line) => /^abstract\b/i.test(line))?.replace(/^abstract\b[:.\s]*/i, '');
        items.set(pii, {
            title: entry.title,
            link: `https://www.sciencedirect.com/science/article/pii/${pii}`,
            author: names ? names.split(/,\s*/).map((name) => ({ name })) : undefined,
            pubDate: date ? parseDate(date) : undefined,
            description: abstract ? escapeText(abstract) : undefined,
        });
    }
    const entries = items.entries().toArray();
    const batchSize = 45;
    const batches = Array.from({ length: Math.ceil(entries.length / batchSize) }, (_, i) => entries.slice(i * batchSize, (i + 1) * batchSize));
    await pMap(
        batches,
        async (batch) => {
            try {
                await enrich(batch);
            } catch (error) {
                logger.warn(`ScienceDirect metadata lookup failed. Keeping publisher entries. ${error}`);
            }
        },
        { concurrency: 1 }
    );
    return {
        title: feed.title,
        link: feed.link,
        item: items.values().toArray(),
    };
}
