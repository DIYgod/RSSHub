import { load } from 'cheerio';

import { parseDate } from '@/utils/time';

import type { LiteratureResponse } from './types';

export const baseUrl = 'https://inspirehep.net';

// Full records make a page of 25 results over 1 MB and take a minute to arrive, ask only for what parseLiterature reads
export const literatureFields = 'titles.title,abstracts.value,keywords.value,authors.full_name,authors.first_name,authors.last_name,authors.affiliations.value';

export const parseLiterature = (hits: LiteratureResponse['hits']['hits']) =>
    hits.map((item) => ({
        title: load(item.metadata.titles[0].title).text(),
        link: `${baseUrl}/literature/${item.id}`,
        description: item.metadata.abstracts?.map((a) => `<span>${a.value}</span>`).join('<br>'),
        pubDate: parseDate(item.created),
        updated: parseDate(item.updated),
        category: item.metadata.keywords?.map((k) => k.value),
        author: item.metadata.authors.map((a) => `${a.full_name || [a.first_name, a.last_name].filter(Boolean).join(' ')}${a.affiliations ? ` (${a.affiliations.map((aff) => aff.value).join(', ')})` : ''}`).join(', '),
    }));
