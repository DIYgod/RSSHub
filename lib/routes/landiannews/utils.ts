import { load } from 'cheerio';
import sanitizeHtml from 'sanitize-html';

import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.landiannews.com/';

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

/** Replaces every `article.post-card` with a plain `<p><a>` link built from its `a.title`. */
const replacePostCards = (html: string) => {
    const $ = load(html, null, false);
    $('article.post-card').each((_, card) => {
        const title = $(card).find('a.title');
        const link = $('<a>').attr('href', title.attr('href')).text(title.text());
        $(card).replaceWith($('<p>').append(link));
    });
    return $.html();
};

async function fetchNewsItems(apiUrl: string) {
    const data = await ofetch(apiUrl);

    return data.map((item) => ({
        title: getRenderedText(item.title.rendered),
        description: replacePostCards(item.content?.rendered ?? ''),
        link: item.link,
        pubDate: getPubDate(item.date_gmt, item.date),
        author: item._embedded.author[0].name,
        category: item._embedded['wp:term'].flat().map((term) => term.name),
    }));
}

export { fetchCategory, fetchNewsItems, fetchTag };
