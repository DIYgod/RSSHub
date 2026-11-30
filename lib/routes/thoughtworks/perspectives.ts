import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { baseUrl, cleanContent } from './utils';

const landingUrl = `${baseUrl}/perspectives`;

const months = 'January|February|March|April|May|June|July|August|September|October|November|December';

// Page chrome around the article body: banners, navigation, tags, AI summary, subscribe forms, sharing and promo blocks.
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

type Edition = {
    edition: number;
    title: string;
    link: string;
};

export const route: Route = {
    path: '/perspectives',
    name: 'Perspectives',
    url: 'www.thoughtworks.com/perspectives',
    example: '/thoughtworks/perspectives',
    description: 'One item per Perspectives edition, newest first (20 by default, use the `limit` parameter for more), with the full report text.',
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
            source: ['www.thoughtworks.com/perspectives'],
            target: '/perspectives',
        },
    ],
    handler,
};

const parseEditionDate = (text: string) => {
    const published = new RegExp(`Published:\\s*((?:${months})\\s+\\d{1,2},\\s*\\d{4})`, 'i').exec(text)?.[1];
    if (published) {
        return parseDate(published, 'MMMM D, YYYY');
    }
    // "Edition #39 | August 2026" or "EDITION #7 I RELEASED OCTOBER 2019"
    const match = new RegExp(`Edition\\s*#\\s*\\d+\\W+(?:I\\s+)?(?:released\\s+)?(${months})\\s+(\\d{4})`, 'i').exec(text);
    if (!match) {
        return;
    }
    const month = match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase();
    return parseDate(`${month} ${match[2]}`, 'MMMM YYYY');
};

const fetchEdition = (edition: Edition) =>
    cache.tryGet(edition.link, async () => {
        const html = await ofetch(edition.link);
        const $ = load(html);
        const main = $('main').first();

        const heading =
            main
                .find('h1')
                .toArray()
                .map((element) => $(element).text().trim())
                .find((text) => text.length > 0) ?? edition.title;
        // Some hero banners split the title into "Agentic AI:" and a subtitle.
        const title = heading.endsWith(':') ? `${heading} ${main.find('.hero-banner__overlay__container__subtitle').first().text().trim()}` : heading;
        const pubDate = parseEditionDate(main.text().replaceAll(/\s+/g, ' '));
        const category = main
            .find('.cmp-tags__link')
            .toArray()
            .map((element) => $(element).text().trim())
            .filter(Boolean);

        // Newer editions list contributors in a highlight card; use them as authors and keep them out of the body.
        const contributors = main.find('.cmp-content-highlight__container__card').filter((_, element) => $(element).text().trimStart().startsWith('Contributors'));
        const author = contributors
            .find('b, strong')
            .toArray()
            .map((element) => $(element).text().trim())
            .filter((name) => name && name !== 'Contributors');
        contributors.remove();

        // Lazy-loaded images keep the real URL in data-src.
        main.find('img[data-src]').each((_, element) => {
            $(element).attr('src', $(element).attr('data-src'));
        });
        main.find('img[src]').each((_, element) => {
            $(element).attr('src', new URL($(element).attr('src')!, baseUrl).href);
        });

        main.find(chromeSelectors.join(', ')).remove();
        main.find('img[src^="data:"]').remove();
        // The title, edition date and read time are in the intro block; the standfirst after them stays.
        main.find('h1').remove();
        main.find('p')
            .filter((_, element) => /Edition\s*#\s*\d+|^Read time:/i.test($(element).text().trim()))
            .remove();

        return {
            title,
            link: edition.link,
            description: cleanContent($, main),
            pubDate,
            author: author.length > 0 ? author.map((name) => ({ name })) : undefined,
            category: category.length > 0 ? category : undefined,
            image: $('meta[property="og:image"]').attr('content'),
        };
    });

async function handler(ctx: Context) {
    const limit = getRouteLimit(ctx, 20);

    const landingHtml = await ofetch(landingUrl);
    const $ = load(landingHtml);

    const editions = new Map<number, Edition>();
    for (const element of $('main a[href*="/perspectives/edition"]').toArray()) {
        const href = new URL($(element).attr('href')!, baseUrl);
        const number = href.pathname.match(/^\/perspectives\/edition(\d+)-/)?.[1];
        if (!number || editions.has(Number(number))) {
            continue;
        }
        // The newest edition is linked by its executive summary; the full report is the parent page.
        const link = `${baseUrl}${href.pathname.replace(/\/summary\/?$/, '')}`;
        editions.set(Number(number), {
            edition: Number(number),
            title: $(element).attr('alt') || $(element).attr('data-event-label') || $(element).text().trim(),
            link,
        });
    }

    const items = await pMap(
        editions
            .values()
            .toArray()
            .toSorted((a, b) => b.edition - a.edition)
            .slice(0, limit),
        async (edition): Promise<DataItem> => {
            try {
                return await fetchEdition(edition);
            } catch (error) {
                // Keep the edition in the feed if its page has gone missing.
                logger.error(`thoughtworks/perspectives: failed to fetch ${edition.link}: ${error}`);
                return { title: edition.title, link: edition.link };
            }
        },
        { concurrency: 5 }
    );

    return {
        title: 'Thoughtworks Perspectives',
        description: $('meta[name="description"]').attr('content'),
        link: landingUrl,
        language: 'en' as const,
        item: items,
    };
}
