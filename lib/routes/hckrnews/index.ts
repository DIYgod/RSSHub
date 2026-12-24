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

const hnItemUrl = (id: string) => `https://news.ycombinator.com/item?id=${id}`;

async function handler(ctx: Context) {
    const filter = (ctx.req.param('filter') ?? '20') as Filter;
    if (!Object.hasOwn(filterLabels, filter)) {
        throw new InvalidParameterError(`Unknown filter "${filter}". Use one of: ${Object.keys(filterLabels).join(', ')}.`);
    }

    const html = await ofetch(`${rootUrl}/`);
    const $ = load(html);
    const days: Day[] = $('#entries ul.entries')
        .toArray()
        .map((list) => ({
            id: $(list).attr('id')!,
            entries: $(list)
                .find('li.entry')
                .toArray()
                .map((element) => {
                    const entry = $(element);
                    const hn = entry.find('a.hn');
                    const anchor = entry.find('a.link');
                    anchor.find('.source').remove();
                    const comments = hn.find('.comments').text().trim();
                    return {
                        id: entry.attr('id')!,
                        title: anchor.text().trim(),
                        link: anchor.attr('href')!,
                        points: Number(hn.find('.points').text()),
                        comments: comments ? Number(comments) : undefined,
                        date: Number(hn.attr('data-date')),
                        homepage: hn.find('.points').hasClass('homepage'),
                        dead: anchor.hasClass('dead'),
                    };
                }),
        }))
        .filter((day) => day.entries.length);
    if (days.length === 1) {
        // The homepage normally carries today and yesterday; fall back to the day archive otherwise
        const id = Temporal.PlainDate.from(days[0].id).subtract({ days: 1 }).toString().replaceAll('-', '');
        try {
            const entries = await ofetch<JsonEntry[]>(`${rootUrl}/data/${id}.js`, { parseResponse: JSON.parse });
            days.push({
                id,
                entries: entries.map((entry) => ({
                    id: entry.id,
                    title: entry.link_text!,
                    link: entry.link || hnItemUrl(entry.id),
                    points: Number(entry.points),
                    comments: Number(entry.comments),
                    date: Number(entry.date),
                    homepage: Boolean(entry.homepage),
                    dead: Boolean(entry.dead),
                })),
            });
        } catch (error) {
            logger.warn(`hckrnews: no archive for ${id}: ${error}`);
        }
    }

    const entries = days
        .slice(0, 2)
        .flatMap((day) => {
            if (filter === 'all') {
                return day.entries;
            }
            if (filter === 'homepage') {
                return day.entries.filter((entry) => entry.homepage);
            }
            // Mirrors Day.pointsAbove() in the site's script: the cutoff is the points of the
            // n-th best story, where n is scaled by how many hours of the day are covered.
            const base = filter === 'half' ? Math.floor(day.entries.length / 2) : Number(filter);
            const dates = day.entries.map((entry) => entry.date);
            const hours = Math.trunc((Math.max(...dates) - Math.min(...dates)) / 3600);
            const count = Math.ceil((hours / 24) * base);
            const byPoints = day.entries.map((entry) => entry.points).toSorted((a, b) => b - a);
            const threshold = (count >= byPoints.length ? byPoints.at(-1) : byPoints[count - 1]) || 1;
            return day.entries.filter((entry) => entry.points >= threshold);
        })
        .filter((entry) => !entry.dead)
        .slice(0, getRouteLimit(ctx));

    const items = await pMap(
        entries,
        async (entry): Promise<DataItem> => {
            const commentsUrl = hnItemUrl(entry.id);
            const detail = await cache.tryGet(commentsUrl, async () => {
                const item = await ofetch<HnItem | null>(`https://hacker-news.firebaseio.com/v0/item/${entry.id}.json`);
                return { by: item?.by, text: item?.text };
            });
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
