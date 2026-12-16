import { load } from 'cheerio';
import sanitizeHtml from 'sanitize-html';

import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.landiannews.com/';
const articleBaseUrl = 'https://www.landian.news/';

const getRenderedText = (html: string) => sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} });

const getPubDate = (dateGmt?: string, date?: string) => (dateGmt ? parseDate(dateGmt, 0) : date ? parseDate(date, 8) : undefined);

const fetchTaxonomy = async (slug: string, type: 'categories' | 'tags') => {
    const url = new URL(`wp-json/wp/v2/${type}`, rootUrl);
    url.searchParams.set('slug', slug);
    const taxonomyUrl = url.href;
    const cachedTaxonomy = await cache.tryGet(taxonomyUrl, async () => {
        const taxonomyData = await ofetch(taxonomyUrl);
        if (!taxonomyData[0] || !taxonomyData[0].id || !taxonomyData[0].name) {
            throw new Error(`${type} ${slug} not found`);
        }
        return { id: taxonomyData[0].id, name: taxonomyData[0].name };
    });
    return cachedTaxonomy;
};

const fetchCategory = async (categorySlug: string) => await fetchTaxonomy(categorySlug, 'categories');
const fetchTag = async (tagSlug: string) => await fetchTaxonomy(tagSlug, 'tags');

const normalizeText = (value: string): string => value.replaceAll(/\s+/g, ' ').trim();

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Resolves a raw href against the news site, dropping unusable values. */
const resolveHref = (href?: string): string | undefined => {
    const raw = href?.trim();
    if (!raw || raw.startsWith('#')) {
        return undefined;
    }
    try {
        const url = new URL(raw, articleBaseUrl);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return undefined;
        }
        return url.href;
    } catch {
        return undefined;
    }
};

/**
 * Replaces every `article.post-card` with a plain link built from its `a.title`, leaving all other
 * markup byte-for-byte untouched by slicing the original string instead of re-serializing the DOM.
 * Cards without a usable href or title are kept as-is.
 */
const cleanRelatedPostCards = (html: string): string => {
    if (!html || !html.includes('post-card')) {
        return html;
    }
    const $ = load(html, { sourceCodeLocationInfo: true });
    const replacements: Array<{ start: number; end: number; value: string }> = [];
    $('article.post-card').each((_index, element) => {
        const location = element.sourceCodeLocation;
        if (!location) {
            return;
        }
        const $anchor = $(element).find('a.title').first();
        const href = resolveHref($anchor.attr('href'));
        const title = normalizeText($anchor.text());
        if (!href || !title) {
            return;
        }
        replacements.push({
            start: location.startOffset,
            end: location.endOffset,
            value: `<p><a href="${escapeHtml(href)}">${escapeHtml(title)}</a></p>`,
        });
    });
    let result = html;
    for (let index = replacements.length - 1; index >= 0; index -= 1) {
        const replacement = replacements[index];
        result = `${result.slice(0, replacement.start)}${replacement.value}${result.slice(replacement.end)}`;
    }
    return result;
};

async function fetchNewsItems(apiUrl: string) {
    const data = await ofetch(apiUrl);

    return data.map((item) => ({
        title: getRenderedText(item.title.rendered),
        description: cleanRelatedPostCards(item.content?.rendered ?? ''),
        link: item.link,
        pubDate: getPubDate(item.date_gmt, item.date),
        author: item._embedded.author[0].name,
        category: item._embedded['wp:term'].flat().map((term) => term.name),
    }));
}

export { fetchCategory, fetchNewsItems, fetchTag };
