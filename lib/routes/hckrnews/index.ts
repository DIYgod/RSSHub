import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const rootUrl = 'https://hckrnews.com';

const filterLabels = {
    '10': 'top 10',
    '20': 'top 20',
    half: 'top 50%',
    homepage: 'homepage',
    all: 'all',
};

type Filter = keyof typeof filterLabels;

interface Entry {
    id: string;
    title: string;
    link: string;
    points: number;
    comments?: number;
    date: number;
    homepage: boolean;
    dead: boolean;
}

interface Day {
    id: string;
    entries: Entry[];
}

interface JsonEntry {
    id: string;
    link_text?: string;
    link?: string;
    points?: number | string;
    comments?: number | string;
    date: number | string;
    homepage?: boolean;
    dead?: boolean | string;
}

interface HnItem {
    by?: string;
    text?: string;
}

export const route: Route = {
    path: '/:filter?',
    categories: ['programming'],
    view: ViewType.Articles,
    example: '/hckrnews/20',
    parameters: {
        filter: {
            description: 'One of the site’s own views, default to `20`',
            default: '20',
            options: [
                { value: '10', label: 'top 10' },
                { value: '20', label: 'top 20' },
                { value: 'half', label: 'top 50%' },
                { value: 'homepage', label: 'homepage' },
                { value: 'all', label: 'all' },
            ],
        },
    },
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
            source: ['hckrnews.com/'],
            target: '/',
        },
    ],
    name: 'Top Stories',
    maintainers: ['Rjnishant530'],
    handler,
    url: 'hckrnews.com/',
    description: `Hacker News stories from today and the latest complete day (UTC), as shown on hckrnews.com with the selected view applied.

- \`10\` / \`20\`: the day's 10 or 20 highest-scoring stories. The site scales this down for a partial day, so today's list grows through the day
- \`half\`: the top 50% of the day's stories by points
- \`homepage\`: stories that reached the Hacker News front page
- \`all\`: every story of the day

Each item links to the story and carries its points, comment count and Hacker News discussion link. Ask HN and other text posts include the post body.`,
};

const toNumber = (value: number | string | undefined) => {
    const number = Number(value);
    return value === undefined || value === '' || Number.isNaN(number) ? undefined : number;
};

const hnItemUrl = (id: string) => `https://news.ycombinator.com/item?id=${id}`;

const parseHomepage = (html: string): Day[] => {
    const $ = load(html);
    return $('#entries ul.entries')
        .toArray()
        .map((list) => ({
            id: $(list).attr('id') ?? '',
            entries: $(list)
                .find('li.entry')
                .toArray()
                .map((element) => {
                    const entry = $(element);
                    const hn = entry.find('a.hn');
                    const anchor = entry.find('a.link');
                    anchor.find('.source').remove();
                    const id = entry.attr('id') ?? '';
                    return {
                        id,
                        title: anchor.text().trim(),
                        link: anchor.attr('href') || hnItemUrl(id),
                        points: toNumber(hn.find('.points').text().trim()) ?? 0,
                        comments: toNumber(hn.find('.comments').text().trim()),
                        date: Number(hn.attr('data-date')),
                        homepage: hn.find('.points').hasClass('homepage'),
                        dead: anchor.hasClass('dead'),
                    };
                }),
        }));
};

const fromJson = (entry: JsonEntry): Entry => ({
    id: entry.id,
    title: entry.link_text ?? '',
    link: entry.link || hnItemUrl(entry.id),
    points: toNumber(entry.points) ?? 0,
    comments: toNumber(entry.comments),
    date: Number(entry.date),
    homepage: Boolean(entry.homepage),
    dead: Boolean(entry.dead) && entry.dead !== 'null' && entry.dead !== 'false',
});

const previousDayId = (dayId: string) =>
    Temporal.PlainDate.from(`${dayId.slice(0, 4)}-${dayId.slice(4, 6)}-${dayId.slice(6, 8)}`)
        .subtract({ days: 1 })
        .toString()
        .replaceAll('-', '');

// Mirrors Day.pointsAbove() in the site's script: the cutoff is the points of the
// n-th best story, where n is scaled by how many hours of the day are covered.
const pointsThreshold = (entries: Entry[], filter: Filter) => {
    const base = filter === 'half' ? Math.floor(entries.length / 2) : Number(filter);
    const dates = entries.map((entry) => entry.date);
    const hours = Math.trunc((Math.max(...dates) - Math.min(...dates)) / 3600);
    const count = Math.ceil((hours / 24) * base);
    const byPoints = entries.map((entry) => entry.points).toSorted((a, b) => b - a);
    const threshold = count >= byPoints.length ? byPoints.at(-1) : byPoints[count - 1];
    return threshold || 1;
};

const applyFilter = (entries: Entry[], filter: Filter) => {
    if (filter === 'all') {
        return entries;
    }
    if (filter === 'homepage') {
        return entries.filter((entry) => entry.homepage);
    }
    const threshold = pointsThreshold(entries, filter);
    return entries.filter((entry) => entry.points >= threshold);
};

const getDays = async () => {
    const days = parseHomepage(await ofetch(`${rootUrl}/`)).filter((day) => day.entries.length);
    if (days.length === 1) {
        // The homepage normally carries today and yesterday; fall back to the day archive otherwise
        const id = previousDayId(days[0].id);
        try {
            const entries = await ofetch<JsonEntry[]>(`${rootUrl}/data/${id}.js`, { parseResponse: JSON.parse });
            if (entries.length) {
                days.push({ id, entries: entries.map((entry) => fromJson(entry)) });
            }
        } catch (error) {
            logger.warn(`hckrnews: no archive for ${id}: ${error}`);
        }
    }
    return days.slice(0, 2);
};

async function handler(ctx: Context) {
    const filter = (ctx.req.param('filter') ?? '20') as Filter;
    if (!Object.hasOwn(filterLabels, filter)) {
        throw new InvalidParameterError(`Unknown filter "${filter}". Use one of: ${Object.keys(filterLabels).join(', ')}.`);
    }

    const days = await getDays();
    const seen = new Set<string>();
    const entries = days
        .flatMap((day) => applyFilter(day.entries, filter).toSorted((a, b) => b.date - a.date))
        // Dead stories carry no title on the site
        .filter((entry) => !entry.dead && entry.title)
        .filter((entry) => !seen.has(entry.link) && seen.add(entry.link))
        .slice(0, getRouteLimit(ctx));

    const items = await pMap(
        entries,
        async (entry): Promise<DataItem> => {
            const commentsUrl = hnItemUrl(entry.id);
            let detail: HnItem = {};
            try {
                detail = await cache.tryGet(commentsUrl, async () => {
                    const item = await ofetch<HnItem | null>(`https://hacker-news.firebaseio.com/v0/item/${entry.id}.json`);
                    return { by: item?.by, text: item?.text };
                });
            } catch (error) {
                logger.warn(`hckrnews: failed to fetch HN item ${entry.id}: ${error}`);
            }
            return {
                title: entry.title,
                link: entry.link,
                description: renderDescription({ text: detail.text, commentsUrl, points: entry.points, comments: entry.comments }),
                pubDate: parseDate(entry.date * 1000),
                author: detail.by,
                upvotes: entry.points,
                comments: entry.comments,
                commentsUrl,
            };
        },
        { concurrency: 5 }
    );

    return {
        title: `hckr news - ${filterLabels[filter]}`,
        link: `${rootUrl}/`,
        description: 'Hacker News sorted by time',
        language: 'en' as const,
        item: items,
    };
}
