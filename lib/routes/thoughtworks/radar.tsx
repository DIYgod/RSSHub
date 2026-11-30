import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Context } from 'hono';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { baseUrl, cleanContent, formatSize, getPdfLength } from './utils';

const radarUrl = `${baseUrl}/radar`;
const archiveUrl = `${baseUrl}/radar/archive`;

// e.g. /content/dam/thoughtworks/documents/radar/2026/04/tr_technology_radar_vol_34_en_1.pdf
const pdfPattern = /\/documents\/radar\/(\d{4})\/(\d{2})\/tr_technology_radar_vol_(\d+)_en[^/]*\.pdf$/;

type Theme = {
    title: string;
    content: string;
};

type Volume = {
    volume: number;
    year: string;
    month: string;
    pdfUrl: string;
};

export const route: Route = {
    path: '/radar',
    name: 'Technology Radar',
    url: 'www.thoughtworks.com/radar/archive',
    example: '/thoughtworks/radar',
    description: `One item per Technology Radar volume, newest first (20 by default, use the \`limit\` parameter for more). Each item links to and encloses the volume's English PDF. The newest volume also includes its themes from the Technology Radar page; older volumes have no web page, so their items carry only the PDF link.`,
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
            source: ['www.thoughtworks.com/radar/archive', 'www.thoughtworks.com/radar'],
            target: '/radar',
        },
    ],
    handler,
};

const collectVolumes = ($: CheerioAPI, volumes: Map<number, Volume>) => {
    for (const element of $('a[href*="/documents/radar/"]').toArray()) {
        const pdfUrl = new URL($(element).attr('href')!, baseUrl).href;
        const match = new URL(pdfUrl).pathname.match(pdfPattern);
        if (!match) {
            continue;
        }
        const [, year, month, volume] = match;
        if (!volumes.has(Number(volume))) {
            volumes.set(Number(volume), { volume: Number(volume), year, month, pdfUrl });
        }
    }
};

const parseCurrentVolume = ($: CheerioAPI) => {
    const headline = $('.hero-banner__headline-wrapper').text();
    const volume = headline.match(/Volume\s+(\d+)/i)?.[1];

    const themes: Theme[] = $('.cmp-sidebyside-image-and-text')
        .toArray()
        .map((element) => {
            const block = $(element);
            return {
                title: block.find('.cmp-image-and-text__container__text__title').text().trim(),
                content: cleanContent($, block.find('.cmp-image-and-text__container__text .text-typography')) ?? '',
            };
        })
        .filter((theme) => theme.title && theme.content);

    return { volume: volume ? Number(volume) : undefined, themes };
};

const renderDescription = (pdfUrl: string, length: number | undefined, themes: Theme[]) =>
    renderToString(
        <>
            <p>
                <a href={pdfUrl}>Download the PDF (English){formatSize(length)}</a>
            </p>
            {themes.length > 0 ? (
                <>
                    <h2>Themes for this volume</h2>
                    {themes.map((theme) => (
                        <>
                            <h3>{theme.title}</h3>
                            {raw(theme.content)}
                        </>
                    ))}
                </>
            ) : null}
        </>
    );

async function handler(ctx: Context) {
    const limit = getRouteLimit(ctx, 20);

    const [archiveHtml, radarHtml] = await Promise.all([ofetch(archiveUrl), ofetch(radarUrl)]);
    const $archive = load(archiveHtml);
    const $radar = load(radarHtml);

    // The newest volume appears only in the archive's download card, so collect every English PDF link on both pages.
    const volumes = new Map<number, Volume>();
    collectVolumes($archive, volumes);
    collectVolumes($radar, volumes);

    const current = parseCurrentVolume($radar);

    const items = await pMap(
        volumes
            .values()
            .toArray()
            .toSorted((a, b) => b.volume - a.volume)
            .slice(0, limit),
        async ({ volume, year, month, pdfUrl }): Promise<DataItem> => {
            const length = await getPdfLength(pdfUrl);
            const themes = volume === current.volume ? current.themes : [];
            return {
                title: `Technology Radar Vol. ${volume}`,
                link: pdfUrl,
                description: renderDescription(pdfUrl, length, themes),
                pubDate: parseDate(`${year}-${month}-01`, 'YYYY-MM-DD'),
                category: themes.length > 0 ? themes.map((theme) => theme.title) : undefined,
                enclosure_url: pdfUrl,
                enclosure_type: 'application/pdf',
                enclosure_length: length,
            };
        },
        { concurrency: 5 }
    );

    return {
        title: 'Thoughtworks Technology Radar',
        description: $archive('meta[name="description"]').attr('content'),
        link: archiveUrl,
        language: 'en' as const,
        item: items,
    };
}
