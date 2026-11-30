import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';

import { baseUrl, cleanContent, formatSize, getPdfLength } from './utils';

const landingUrl = `${baseUrl}/insights/looking-glass`;
const archiveUrl = `${baseUrl}/insights/looking-glass/archive`;

type Chapter = {
    title: string;
    link: string;
};

type Edition = {
    year: number;
    pdfUrl: string;
    intro?: string;
    chapters: Chapter[];
};

export const route: Route = {
    path: '/looking-glass',
    name: 'Looking Glass',
    url: 'www.thoughtworks.com/insights/looking-glass',
    example: '/thoughtworks/looking-glass',
    description: `One item per yearly Looking Glass report, newest first, with the report's PDF as the link and enclosure. The current edition also includes its introduction and links to its lens pages; previous editions are listed on the archive page as PDFs only. The site gives only the edition year, so items have no publication date.`,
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
            source: ['www.thoughtworks.com/insights/looking-glass', 'www.thoughtworks.com/insights/looking-glass/archive'],
            target: '/looking-glass',
        },
    ],
    handler,
};

const parseCurrentEdition = ($: CheerioAPI): Edition | undefined => {
    const year = $('h1').first().text().match(/\d{4}/)?.[0];
    const pdfLink = $('a[href$=".pdf"]')
        .filter((_, element) => /looking[-_]glass/i.test($(element).attr('href')!))
        .first();
    if (!year || pdfLink.length === 0) {
        return undefined;
    }

    // The introduction sits in the same block as the "Download the report as a PDF" button.
    const intro = pdfLink.closest('.cmp-image-and-text__container__text').find('.text-typography').first();

    const chapters = $('a.cmp-service-cards__card[href*="/insights/looking-glass/"]')
        .toArray()
        .map((element) => ({
            title: $(element).find('.cmp-service-cards__card__title').text().trim(),
            link: new URL($(element).attr('href')!, baseUrl).href,
        }))
        .filter((chapter) => chapter.title);

    return {
        year: Number(year),
        pdfUrl: new URL(pdfLink.attr('href')!, baseUrl).href,
        intro: intro.length > 0 ? cleanContent($, intro) : undefined,
        chapters,
    };
};

const parsePreviousEditions = ($: CheerioAPI): Edition[] =>
    $('.cmp-service-cards')
        .filter((_, element) => $(element).find('.cmp-service-cards__header').text().trim() === 'Previous reports')
        .find('a.cmp-service-cards__card[href$=".pdf"]')
        .toArray()
        .map((element) => ({
            year: Number($(element).find('.cmp-service-cards__card__title').text().match(/\d{4}/)?.[0]),
            pdfUrl: new URL($(element).attr('href')!, baseUrl).href,
            chapters: [],
        }))
        .filter((edition) => edition.year > 0);

const renderDescription = (edition: Edition, length?: number) =>
    renderToString(
        <>
            <p>
                <a href={edition.pdfUrl}>Download the report as a PDF{formatSize(length)}</a>
            </p>
            {edition.intro ? raw(edition.intro) : null}
            {edition.chapters.length > 0 ? (
                <>
                    <h2>Lenses</h2>
                    <ul>
                        {edition.chapters.map((chapter) => (
                            <li>
                                <a href={chapter.link}>{chapter.title}</a>
                            </li>
                        ))}
                    </ul>
                </>
            ) : null}
        </>
    );

async function handler(ctx: Context) {
    const limit = getRouteLimit(ctx, 20);

    const [landingHtml, archiveHtml] = await Promise.all([ofetch(landingUrl), ofetch(archiveUrl)]);
    const $landing = load(landingHtml);

    const editions = new Map<number, Edition>();
    const current = parseCurrentEdition($landing);
    if (current) {
        editions.set(current.year, current);
    }
    const previousEditions = parsePreviousEditions(load(archiveHtml));
    for (const edition of previousEditions) {
        if (!editions.has(edition.year)) {
            editions.set(edition.year, edition);
        }
    }

    const items = await pMap(
        editions
            .values()
            .toArray()
            .toSorted((a, b) => b.year - a.year)
            .slice(0, limit),
        async (edition): Promise<DataItem> => {
            const length = await getPdfLength(edition.pdfUrl);
            const lenses = edition.chapters.map((chapter) => chapter.title).filter((title) => title !== 'Glossary');
            return {
                title: `Looking Glass ${edition.year}`,
                link: edition.pdfUrl,
                description: renderDescription(edition, length),
                category: lenses.length > 0 ? lenses : undefined,
                enclosure_url: edition.pdfUrl,
                enclosure_type: 'application/pdf',
                enclosure_length: length,
            };
        },
        { concurrency: 5 }
    );

    return {
        title: 'Thoughtworks Looking Glass',
        description: $landing('meta[name="description"]').attr('content'),
        link: landingUrl,
        language: 'en' as const,
        item: items,
    };
}
