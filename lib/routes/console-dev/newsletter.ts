import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const rootUrl = 'https://console.dev';
const listUrl = `${rootUrl}/newsletter`;

interface IssueEntry {
    kind: 'review' | 'beta';
    title: string;
    link: string;
    reviewUrl?: string;
    tagline?: string;
    inlineHtml?: string;
    website?: string;
    image?: string;
    section?: string;
    pubDate?: string;
    author?: string;
}

const absolutize = ($: CheerioAPI, base: string) => {
    $('a[href]').each((_, element) => {
        const anchor = $(element);
        anchor.attr('href', new URL(anchor.attr('href')!, base).href);
    });
    $('img[src]').each((_, element) => {
        const img = $(element);
        img.attr('src', new URL(img.attr('src')!, base).href);
    });
};

const parseIssue = (issueUrl: string): Promise<IssueEntry[]> =>
    cache.tryGet(issueUrl, async () => {
        const html = await ofetch(issueUrl);
        const $ = load(html);
        absolutize($, issueUrl);

        const pubDate = $('#edition-title time').attr('datetime');
        const author = $('.archive-heading .review-attribution a[rel="author"]').text().trim() || undefined;

        return $('article.archive-item')
            .toArray()
            .map((element): IssueEntry => {
                const item = $(element);
                const isReview = item.hasClass('archive-item-review');
                const reviewUrl = item.find('h3 a[href*="/tools/"]').attr('href');
                const website = item.find('.archive-actions a:contains("Visit website")').attr('href');
                // Old editions have no review page and print the review text inline
                const inlineHtml = item
                    .children('p:not(.archive-description):not(.archive-actions)')
                    .toArray()
                    .map((paragraph) => $.html(paragraph))
                    .join('');

                return {
                    kind: isReview ? 'review' : 'beta',
                    title: item.find('h3').text().trim(),
                    link: reviewUrl ?? `${issueUrl}#${item.attr('id')}`,
                    reviewUrl,
                    tagline: item.find('.archive-description').text().trim() || undefined,
                    inlineHtml: inlineHtml || undefined,
                    website,
                    image: item.find('img.tool-icon').attr('src'),
                    section: item.closest('section.archive-section').find('h2').first().text().trim() || undefined,
                    pubDate,
                    author,
                };
            });
    });

const fallbackItem = (entry: IssueEntry): DataItem => ({
    title: entry.title,
    link: entry.link,
    description: renderDescription({ tagline: entry.tagline, body: entry.inlineHtml, website: entry.website }),
    pubDate: entry.pubDate ? parseDate(entry.pubDate) : undefined,
    author: entry.author,
    category: entry.section ? [entry.section] : undefined,
    image: entry.image,
});

const fetchReview = (entry: IssueEntry, reviewUrl: string): Promise<DataItem> =>
    cache.tryGet(reviewUrl, async () => {
        const html = await ofetch(reviewUrl);
        const $ = load(html);
        absolutize($, reviewUrl);

        const hash = new URL(reviewUrl).hash.slice(1);
        const review = $(`span[id="${hash}"]`).closest('article.profile-review');
        if (!review.length) {
            throw new Error(`review ${hash} not found`);
        }

        const date = review.find('header time').attr('datetime') ?? entry.pubDate;
        const author = review.find('header a[rel="author"]').text().trim();
        const topics = review
            .children('p.review-attribution')
            .text()
            .replace(/^Topics covered:/, '')
            .split(',')
            .map((topic) => topic.trim())
            .filter(Boolean);
        review.children('header, span, p.review-attribution').remove();
        review.find('[id]').removeAttr('id');
        review.find('[class]').removeAttr('class');

        // The fit summary is written for the tool's latest review only
        const fit = $('section.profile-fit');
        const fitMatches = fit.find('.review-attribution a').attr('href')?.endsWith(`#${hash}`);
        const fitRows = fitMatches
            ? fit
                  .find('.profile-fit-rows > div')
                  .toArray()
                  .map((row) => ({ heading: $(row).find('h3').text().trim(), text: $(row).find('p').text().trim() }))
                  .filter((row) => row.text)
            : [];

        const toolCategory = $('.related-tools-panel a[href*="/tools/categories/"]')
            .text()
            .replace(/^Browse\s+/, '')
            .replace(/\s*→$/, '')
            .trim();

        return {
            title: $('.tool-heading h1').text().trim() || entry.title,
            link: reviewUrl,
            description: renderDescription({
                tagline: $('.tool-heading > p').first().text().trim() || entry.tagline,
                body: review.html() ?? undefined,
                fitTitle: fit.find('h2').first().text().trim(),
                fitRows,
                website: $('.tool-heading a.tool-website').attr('href') ?? entry.website,
            }),
            pubDate: date ? parseDate(date) : undefined,
            author: author || entry.author,
            category: [...new Set([toolCategory, ...topics].filter(Boolean))],
            image: $('.tool-heading img.tool-icon').attr('src') ?? entry.image,
        };
    });

const toItem = async (entry: IssueEntry): Promise<DataItem> => {
    if (!entry.reviewUrl) {
        return fallbackItem(entry);
    }
    try {
        return await fetchReview(entry, entry.reviewUrl);
    } catch (error) {
        // Keep the entry with its newsletter summary when the review page is unavailable, without caching the fallback
        logger.warn(`console-dev: failed to fetch ${entry.reviewUrl}: ${error}`);
        return fallbackItem(entry);
    }
};

async function handler(ctx: Context): Promise<Data> {
    const limit = getRouteLimit(ctx, 20);

    const html = await ofetch(listUrl);
    const $ = load(html);
    // Each edition carries about two reviews and five betas
    const issueUrls = [
        ...new Set(
            $('a.archive-card')
                .toArray()
                .map((element) => new URL($(element).attr('href')!, listUrl).href)
        ),
    ].slice(0, Math.max(1, Math.ceil(limit / 5)));

    const issues = await pMap(issueUrls, parseIssue, { concurrency: 5 });
    const seen = new Set<string>();
    const entries = issues
        .flat()
        .filter((entry) => {
            if (seen.has(entry.link)) {
                return false;
            }
            seen.add(entry.link);
            return true;
        })
        .slice(0, limit);

    const items = await pMap(entries, toItem, { concurrency: 5 });

    return {
        title: 'Console - Newsletter',
        description: $('.archive-heading p').first().text().trim() || 'Reviews of the most interesting devtools and latest beta releases.',
        link: listUrl,
        image: `${rootUrl}/static/img/favicon.png`,
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/newsletter',
    name: 'Newsletter',
    url: 'console.dev/newsletter',
    example: '/console-dev/newsletter',
    description:
        'Tools and betas from the latest Console newsletter editions. Each reviewed tool is one item with the full review from its tool page (tagline, what we like, tradeoffs and the "is it a fit?" summary) plus a link to the tool\'s website. Each beta announcement is one item with its one-line description and website link. Sponsors are excluded.',
    categories: ['programming'],
    maintainers: ['Rjnishant530'],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['console.dev/newsletter', 'console.dev/newsletter/:date', 'console.dev'],
            target: '/newsletter',
        },
    ],
    view: ViewType.Articles,
    handler,
};
