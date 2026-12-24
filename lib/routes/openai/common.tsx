import { load } from 'cheerio';
import pMap from 'p-map';

import { config } from '@/config';
import type { DataItem } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { renderMediaFallbackDescription } from './templates/description';

export const BASE_URL = new URL('https://openai.com');

/** Fetch the details of an article. */
const fetchArticleDetails = async (url: string, rssDescription: string) => {
    // Ensure trailing slash to avoid 301 redirect
    const articleUrl = new URL(url);
    if (!articleUrl.pathname.endsWith('/')) {
        articleUrl.pathname += '/';
    }
    const normalizedUrl = articleUrl.href;
    const html = await ofetch(normalizedUrl, {
        // OpenAI article pages return Cloudflare 403 challenges when Undici negotiates HTTP/2.
        allowH2: false,
    });
    const $ = load(html);

    const $article = $('#main article');

    const categories = $('h1')
        .prev()
        .find('a[href]')
        .toArray()
        .map((element) => $(element).text());

    const authors = $('[data-testid="author-list"] a')
        .toArray()
        .map((element) => $(element).text());

    const image = $('meta[property="og:image"]').attr('content');
    const subhead = $('[data-article-hero-copy-region="subhead"]').text();

    // Remove action chrome (Share button, read-aloud player, mobile sticky TOC) before evaluating body content.
    $article.find('[data-article-hero-actions], nav[data-show-toc], template, style, noscript:not(:contains("<video"))').remove();
    $article.find('noscript').each((_, el) => {
        $(el).replaceWith($(el).text());
    });

    // Article header (title, sub title and categories); guard against detaching an ancestor above $article.
    $article.find($article.find('h1').parents().eq(4)).remove();
    $article.find('h1').remove();

    // Remove the trailing "Keep reading" shelf without dropping footnotes or standalone video containers.
    $article
        .children()
        .filter((_, el) => $(el).find('h2').first().text() === 'Keep reading')
        .remove();

    // Article authors and citations
    $article.find('#citations, [data-testid="author-list"]').remove();
    for (const el of $article.find('div').toArray().toReversed()) {
        const $el = $(el);
        if (!$el.text().trim() && $el.find('img, video, audio, iframe, table, pre, blockquote, a[href]').length === 0) {
            $el.remove();
        }
    }

    const videoUrl = html.match(/\\?"videoEmbedUrl\\?"\s*:\s*\\?"(https?:\/\/[^"\\]+(?:\\u0026[^"\\]*)*)/i)?.[1].replaceAll(String.raw`\u0026`, '&');

    return {
        content: $article.text().trim() ? $article.html() : renderMediaFallbackDescription(subhead || rssDescription, image, videoUrl),
        // Categories can be found on https://openai.com/news/ and https://openai.com/research/index/
        categories,
        image,
        author: authors.join(', '),
        link: normalizedUrl,
    };
};

/** Fetch all articles from OpenAI's RSS feed. */
export const fetchArticles = async (limit: number, category?: string): Promise<DataItem[]> => {
    const page = await ofetch('https://openai.com/news/rss.xml', {
        responseType: 'text',
        headers: { 'User-Agent': config.ua },
    });

    const $ = load(page, { xml: true });

    let items = $('item').toArray();
    if (category) {
        items = items.filter((element) => $(element).find('category').text() === category);
    }

    return pMap(
        items.slice(0, limit),
        async (element): Promise<DataItem> => {
            const id = $(element).find('guid').text();
            const title = $(element).find('title').text();
            const rssDescription = $(element).find('description').text().trim();
            const pubDate = parseDate($(element).find('pubDate').text());
            const link = $(element).find('link').text();
            const { content, categories, author, link: articleLink } = await cache.tryGet(`openai:news:detail:v3:${id}`, () => fetchArticleDetails(link, rssDescription));

            return {
                guid: id,
                title,
                link: articleLink,
                pubDate,
                description: content,
                category: categories,
                author,
            };
        },
        { concurrency: 3 }
    );
};
