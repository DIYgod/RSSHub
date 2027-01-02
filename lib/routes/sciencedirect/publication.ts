import { load } from 'cheerio';
import { escapeText } from 'entities';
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
    author?: Array<{ given?: string; family: string; suffix?: string }>;
    'alternative-id': string[];
    created: { 'date-parts': number[][]; 'date-time': string };
    issued: { 'date-parts': number[][] };
};

type OpenAlexWork = {
    doi: string;
    abstract_inverted_index?: Record<string, number[]>;
};

function abstractText(index: Record<string, number[]>) {
    const text = Object.entries(index)
        .flatMap(([word, positions]) => positions.map((position) => ({ position, word })))
        .toSorted((a, b) => a.position - b.position)
        .map(({ word }) => word)
        .join(' ')
        .replace(/^(?:abstract\b[:.\s]*|:\s+)/i, '');
    return escapeText(text);
}

// Resolve publisher item identifiers in small batches so no article page is needed.
async function addMetadata(batch: Array<[string, DataItem]>): Promise<DataItem[]> {
    const identifiers = batch.map(([pii]) => pii).toSorted();
    const crossref = await cache.tryGet(`sciencedirect:crossref:${identifiers.join(',')}`, () =>
        ofetch<{ message: { items: CrossrefWork[] } }>('https://api.crossref.org/works', {
            query: {
                filter: identifiers.map((pii) => `alternative-id:${pii}`).join(','),
                select: 'DOI,author,alternative-id,created,issued',
                rows: identifiers.length,
            },
        })
    );
    return batch.map(([pii, item]) => {
        const work = crossref.message.items.find((work) => work['alternative-id'][0] === pii);
        if (!work) {
            return item;
        }
        return {
            ...item,
            // A parenthesized given name can be read as an RSS email annotation.
            // Use the structured surname first in that case and for compound surnames.
            author:
                work.author?.map(({ given, family, suffix }, _, all) => {
                    if (given && !suffix && (given.includes('(') || (all.length > 1 && family.includes(' ')))) {
                        return { name: `${family}, ${given}` };
                    }
                    return { name: [given, family, suffix].filter(Boolean).join(' ') };
                }) ?? item.author,
            pubDate: work.created['date-parts'][0][0] <= work.issued['date-parts'][0][0] ? parseDate(work.created['date-time']) : item.pubDate,
            doi: work.DOI,
        };
    });
}

async function addAbstracts(items: DataItem[]): Promise<DataItem[]> {
    const dois = items.flatMap((item) => item.doi ?? []).toSorted();
    if (!dois.length) {
        return items;
    }
    const works = await cache.tryGet(`sciencedirect:openalex:${dois.join(',')}`, () =>
        ofetch<{ results: OpenAlexWork[] }>('https://api.openalex.org/works', {
            query: { filter: `doi:${dois.join('|')}`, select: 'doi,abstract_inverted_index', per_page: dois.length },
        })
    );
    return items.map((item) => {
        const index = works.results.find(({ doi }) => doi === `https://doi.org/${item.doi}`)?.abstract_inverted_index;
        return index ? { ...item, description: abstractText(index) } : item;
    });
}

async function handler(ctx) {
    const parameter = ctx.req.param('issn');
    if (!/^\d{4}-?\d{3}[\dX]$/i.test(parameter)) {
        throw new InvalidParameterError('Enter the ScienceDirect ISSN, e.g. 0095-0696.');
    }
    const issn = parameter.replace('-', '').toUpperCase();
    const xml = await ofetch(`https://rss.sciencedirect.com/publication/science/${issn}`, { responseType: 'text' });
    const feed = await parser.parseString(xml);
    if (!feed.title) {
        throw new Error('Missing ScienceDirect publication title. Check the ISSN.');
    }
    const entries = feed.items.flatMap((entry): Array<[string, DataItem]> => {
        const pii = entry.link?.match(/\/pii\/(\w+)/)?.[1];
        if (!pii || !entry.title) {
            return [];
        }
        const $ = load(entry.content ?? '');
        const [date, , authors] = $('p')
            .toArray()
            .map((element) => $(element).text());
        const names = authors.slice('Author(s): '.length);
        return [
            [
                pii,
                {
                    title: entry.title,
                    link: `https://www.sciencedirect.com/science/article/pii/${pii}`,
                    author: names ? names.split(', ').map((name) => ({ name })) : undefined,
                    pubDate: parseDate(date.replace(/^Publication date: (?:Available online )?/, '').replace(/(?<=\d{4})–.*|–\w+/, ''), ['D MMMM YYYY', 'MMMM YYYY', 'YYYY']),
                },
            ],
        ];
    });
    const batchSize = 45;
    const batches = Array.from({ length: Math.ceil(entries.length / batchSize) }, (_, i) => entries.slice(i * batchSize, (i + 1) * batchSize));
    const items = await pMap(
        batches,
        async (batch) => {
            let enriched = batch.map(([, item]) => item);
            try {
                enriched = await addMetadata(batch);
                enriched = await addAbstracts(enriched);
            } catch (error) {
                logger.warn(`ScienceDirect metadata lookup failed. Keeping publisher entries. ${error}`);
            }
            return enriched;
        },
        { concurrency: 1 }
    );
    return {
        title: feed.title,
        link: feed.link,
        item: items.flat(),
    };
}
