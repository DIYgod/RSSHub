import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';

export const baseUrl = 'https://www.thoughtworks.com';

// Page chrome around an article body: banners, navigation, tags, AI summary, subscribe forms, sharing and promo blocks.
const chromeSelectors = [
    '.herobanner',
    '.subnavigation',
    '.subheader',
    '.backNavigation',
    '.tags',
    '.aiSummarization',
    '.authorAndDate',
    '.marketoform',
    '.sharing',
    '.collectionOfMedia',
    '.contentCards',
    '.ctabanner',
    '.imageandtext5050',
    '.separator',
    '.cta-container',
    '.play-pause-container',
    'canvas',
    'button',
    'script',
    'style',
    'noscript',
    'source',
];

export type SearchConfig = Record<string, string>;

export type SearchResult = {
    title: string;
    uri: string;
    excerpt: string;
    raw: {
        sysauthor?: string[];
        tw_published_date?: number;
        tw_topic?: string[];
    };
};

export const getSearchConfig = () =>
    ofetch<SearchConfig>(`${baseUrl}/rest/search/config`, {
        headers: {
            'content-type': 'application/json',
            origin: baseUrl,
        },
    });

/**
 * Query the Coveo index behind the insights pages, newest first.
 * `kind` picks the public token (and, when `useHub` is set, the search hub and pipeline) from /rest/search/config,
 * e.g. BLOG or ARTICLE, which is how the site's own blog and article listings are scoped.
 */
export const searchInsights = async ({ kind, countryLocale, numberOfResults, useHub = false }: { kind: string; countryLocale: string; numberOfResults: number; useHub?: boolean }) => {
    const config = await getSearchConfig();
    const data = await ofetch<{ results: SearchResult[] }>(`${config.SEARCH_PLATFORMURL ?? 'https://platform-eu.cloud.coveo.com'}/rest/search/v2?organizationId=${config.ORGANIZATION_ID ?? 'thoughtworksproductionhcqoag0q'}`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${config[`${kind}_SEARCH_TOKEN`]}`,
            'content-type': 'application/json',
            origin: baseUrl,
            referer: `${baseUrl}/`,
        },
        body: {
            ...(useHub && { searchHub: config[`${kind}_SEARCH_HUB`], pipeline: config[`${kind}_PIPELINE`] }),
            context: { countryLocale },
            fieldsToInclude: ['author', 'language', 'objecttype', 'collection', 'source', 'tw_content_type', 'tw_topic', 'tw_published_date'],
            sortCriteria: '@tw_published_date descending',
            numberOfResults,
            firstResult: 0,
        },
    });
    return data.results;
};

export const getPdfLength = (pdfUrl: string) =>
    cache.tryGet(`thoughtworks:pdf-length:${pdfUrl}`, async () => {
        // The CDN gzips PDFs for clients that accept it and then omits Content-Length, so ask for the raw bytes.
        const response = await ofetch.raw(pdfUrl, {
            method: 'HEAD',
            headers: { 'accept-encoding': 'identity' },
        });
        const length = response.headers.get('content-length');
        return length ? Number(length) : undefined;
    });

export const formatSize = (bytes?: number) => (bytes ? ` (${(bytes / 1024 / 1024).toFixed(1)} MB)` : '');

export const cleanContent = ($: CheerioAPI, content: Cheerio<Element>) => {
    // Drop the empty spacer paragraphs the CMS puts between real ones.
    content
        .find('p')
        .filter((_, p) => $(p).text().trim() === '' && $(p).find('img, a').length === 0)
        .remove();
    content.find('a[href]').each((_, anchor) => {
        $(anchor).attr('href', new URL($(anchor).attr('href')!, baseUrl).href);
    });
    return content.html()?.trim();
};

/** Clean a full article body: real image URLs, page chrome removed, then the same tidy-up as cleanContent. */
export const cleanBody = ($: CheerioAPI, content: Cheerio<Element>) => {
    // Lazy-loaded images keep the real URL in data-src.
    content.find('img[data-src]').each((_, element) => {
        $(element).attr('src', $(element).attr('data-src'));
    });
    content.find(chromeSelectors.join(', ')).remove();
    content.find('img[src^="data:"]').remove();
    content.find('img[src]').each((_, element) => {
        $(element).attr('src', new URL($(element).attr('src')!, baseUrl).href);
    });
    return cleanContent($, content);
};
