import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Element } from 'domhandler';

import type { DataItem } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const movieUrlPrefix = 'https://www.javdatabase.com/movies/';
const imageProxy = 'https://i3.wp.com/';
const centeredLinks = ['Link', 'Suggest an addition/edit/correction', 'votes, average:', 'No Ratings Yet'];

export type MovieEntry = {
    title: string;
    link: string;
};

export function resolveLimit(raw: string | undefined, fallback: number): number {
    const parsed = raw ? Math.trunc(Number(raw)) : NaN;
    return parsed > 0 ? parsed : fallback;
}

export function collectMovies($: CheerioAPI): MovieEntry[] {
    // Idol pages render a FacetWP grid; genre pages do not, so fall back to main.
    let container = $('div.facetwp-template').first();
    if (!container.length) {
        container = $('main').first();
    }
    if (!container.length) {
        container = $('body');
    }

    const movies: MovieEntry[] = [];
    const seen = new Set<string>();

    container.find('div.col-md-3.col-lg-2.col-xxl-2.col-4').each((_, el) => {
        const a = $(el).find('a').first();
        const title = a.text().trim();
        const link = a.attr('href');
        if (!title || !link?.startsWith(movieUrlPrefix) || seen.has(link)) {
            return;
        }
        seen.add(link);
        movies.push({ title, link });
    });

    return movies;
}

export async function parseMovieDetail(movie: MovieEntry): Promise<DataItem | null> {
    try {
        // Failures throw so that tryGet never caches an empty result.
        return await cache.tryGet(movie.link, () => fetchMovieDetail(movie));
    } catch {
        return null;
    }
}

async function fetchMovieDetail(movie: MovieEntry): Promise<DataItem> {
    const response = await ofetch(movie.link);
    const $ = load(response);
    const main = $('main');
    if (!main.length) {
        throw new Error(`No <main> element found at ${movie.link}`);
    }

    const pubDate = readReleaseDate($, main);

    main.find('div.d-none').remove();

    main.find('[style="text-align: center;"]').each((_, el) => {
        const text = $(el).text();
        if (centeredLinks.some((keyword) => text.includes(keyword))) {
            $(el).remove();
        }
    });

    main.find('h4.subhead').each((_, el) => {
        if (!$(el).text().includes('Similar JAV Movies')) {
            return;
        }

        $(el).nextAll().remove();
        $(el).remove();
    });

    main.find('div.entry-footer.clear-both').remove();

    main.find('p.mb-1').each((_, el) => {
        const text = $(el).text();
        if (text.includes('Idol') || text.includes('Favorite')) {
            $(el).remove();
        }
    });

    main.find('a[data-image-src]').each((_, el) => {
        const a = $(el);
        const bigUrl = a.attr('data-image-src');
        if (!bigUrl) {
            return;
        }
        const img = $('<img>').attr('src', bigUrl);
        const alt = a.find('img').attr('alt');
        if (alt) {
            img.attr('alt', alt);
        }
        a.replaceWith(img);
    });

    main.find('img').each((_, el) => {
        const img = $(el);
        const src = img.attr('src');
        if (!src || src.includes('i3.wp.com')) {
            return;
        }
        try {
            const parsed = new URL(src);
            img.attr('src', `${imageProxy}${parsed.host}${parsed.pathname}`);
        } catch {
            // Relative or malformed src, leave it untouched.
        }
    });

    const item: DataItem = {
        title: movie.title,
        description: main.html() || '',
        link: movie.link,
    };
    if (pubDate) {
        item.pubDate = pubDate;
    }

    return item;
}

function readReleaseDate($: CheerioAPI, main: Cheerio<Element>): Temporal.Instant | undefined {
    let pubDate: Temporal.Instant | undefined;
    main.find('p.mb-1').each((_, el) => {
        const text = $(el).text().trim();
        if (!text.includes('Release Date')) {
            return;
        }
        // Slice after the first colon so a time component would survive.
        const value = text.slice(text.indexOf(':') + 1).trim();
        if (!value) {
            return;
        }
        const date = parseDate(value);
        if (date) {
            pubDate = date;
        }
    });
    return pubDate;
}
