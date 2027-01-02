import { load } from 'cheerio';
import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getPlaywrightPage } from '@/utils/playwright';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const rootUrl = 'https://www.kickstarter.com';

const sorts = {
    magic: { label: 'Magic', query: { sort: 'magic' } },
    pwl: { label: 'Projects We Love', query: { sort: 'magic', staff_picks: '1' } },
    popularity: { label: 'Trending', query: { sort: 'popularity' } },
    newest: { label: 'Newest', query: { sort: 'newest' } },
    end_date: { label: 'Ending Soon', query: { sort: 'end_date' } },
    most_funded: { label: 'Most Funded', query: { sort: 'most_funded' } },
    most_backed: { label: 'Most Backed', query: { sort: 'most_backed' } },
} satisfies Record<string, { label: string; query: Record<string, string> }>;

const isSort = (value: string): value is keyof typeof sorts => Object.hasOwn(sorts, value);

const states = {
    live: 'Live',
    successful: 'Successful',
    failed: 'Unsuccessful',
    canceled: 'Canceled',
    suspended: 'Suspended',
    submitted: 'Upcoming',
    started: 'Upcoming',
} satisfies Record<string, string>;

interface KickstarterCategory {
    id: number;
    name: string;
}

interface Project {
    id: number;
    name: string;
    blurb: string;
    goal: number;
    pledged: number;
    state: keyof typeof states;
    currency: string;
    deadline?: number;
    launched_at?: number;
    backers_count: number;
    percent_funded: number;
    staff_pick?: boolean;
    photo: { full: string };
    creator?: { name?: string };
    location: { displayable_name: string };
    category?: { name?: string; parent_name?: string };
    urls: { web: { project: string } };
}

export const route: Route = {
    path: '/discover/:sort?/:category{.+}?',
    name: 'Discover Projects',
    url: 'www.kickstarter.com/discover',
    example: '/kickstarter/discover/newest/technology',
    parameters: {
        sort: {
            description: 'Sort order or collection',
            default: 'magic',
            options: Object.entries(sorts).map(([value, { label }]) => ({ value, label })),
        },
        category: {
            description: 'Category slug as it appears in `www.kickstarter.com/discover/categories/…`, either a top-level category such as `technology` or a subcategory such as `technology/software`. All categories when omitted.',
        },
    },
    description: `Projects from Kickstarter's discover page, optionally narrowed to a category or subcategory.

| Magic | Projects We Love | Trending   | Newest | Ending Soon | Most Funded | Most Backed |
| ----- | ---------------- | ---------- | ------ | ----------- | ----------- | ----------- |
| magic | pwl              | popularity | newest | end_date    | most_funded | most_backed |

Each item carries the project's cover image, blurb and funding progress (pledged, goal, backers, status and deadline). The full campaign story is not included, because Kickstarter only loads it through an authenticated GraphQL request.`,
    categories: ['shopping'],
    features: {
        requirePuppeteer: true,
    },
    radar: [
        {
            source: ['www.kickstarter.com/discover/categories/:category', 'www.kickstarter.com/discover/categories/:category/:subcategory'],
            target: (params) => `/kickstarter/discover/magic/${[params.category, params.subcategory].filter(Boolean).join('/')}`,
        },
        {
            source: ['www.kickstarter.com/discover/pwl'],
            target: '/kickstarter/discover/pwl',
        },
        {
            source: ['www.kickstarter.com/discover', 'www.kickstarter.com/discover/advanced'],
            target: '/kickstarter/discover',
        },
    ],
    maintainers: ['Rjnishant530'],
    view: ViewType.Articles,
    handler,
};

const formatMoney = (amount: number, currency: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);

const formatDay = (timestamp: number) =>
    Temporal.Instant.fromEpochMilliseconds(timestamp * 1000)
        .toString()
        .slice(0, 10);

const allowedResourceTypes = new Set(['document', 'script', 'xhr', 'fetch']);

const requester = () => {
    let browser: Awaited<ReturnType<typeof getPlaywrightPage>> | undefined;
    const get = async (url: string) => {
        if (!browser) {
            const response = await ofetch.raw(url, { minVersion: 'TLSv1.3', responseType: 'text', ignoreResponseError: true });
            if (response.status !== 403) {
                return { status: response.status, body: response._data ?? '' };
            }
            browser = await getPlaywrightPage(rootUrl, {
                closeTimeout: 0,
                noGoto: true,
                onBeforeLoad: async (page) => {
                    await page.route('**/*', (request) => (allowedResourceTypes.has(request.request().resourceType()) ? request.continue() : request.abort()));
                },
            });
        }
        let response = await browser.page.goto(url, { waitUntil: 'domcontentloaded' });
        if (response?.status() === 403) {
            await browser.page.turnstile();
            response = await browser.page.goto(url, { waitUntil: 'domcontentloaded' });
        }
        return { status: response?.status(), body: (await response?.text()) ?? '' };
    };
    return { get, destroy: () => browser?.destroy() };
};

const request = (get: ReturnType<typeof requester>['get'], slug: string) =>
    cache.tryGet(`kickstarter:category:${slug}`, async () => {
        const path = slug
            .split('/')
            .map((part) => encodeURIComponent(part))
            .join('/');
        const { status, body } = await get(`${rootUrl}/discover/categories/${path}`);
        if (status !== 200 && status !== 404) {
            throw new Error(`Kickstarter category request failed with status ${status ?? 'unknown'}.`);
        }
        const $ = load(body);
        const categoryData = $('[data-category]').attr('data-category');
        const parentData = $('[data-parent-category]').attr('data-parent-category');
        if (!categoryData) {
            throw new InvalidParameterError(`Unknown Kickstarter category "${slug}". Use a slug from www.kickstarter.com/discover/categories, such as "technology" or "technology/software".`);
        }
        const category = JSON.parse(categoryData).category as KickstarterCategory;
        const parent = parentData ? (JSON.parse(parentData).category as KickstarterCategory | null) : null;
        return { id: category.id, name: parent ? `${parent.name} / ${category.name}` : category.name };
    }) as Promise<{ id: number; name: string }>;

const renderProject = (project: Project): DataItem => {
    const facts = [
        {
            label: 'Pledged',
            value: `${formatMoney(project.pledged, project.currency)} of ${formatMoney(project.goal, project.currency)} goal (${Math.round(project.percent_funded)}% funded)`,
        },
        { label: 'Backers', value: project.backers_count.toLocaleString('en-US') },
        { label: 'Status', value: states[project.state] },
        ...(project.deadline ? [{ label: project.state === 'live' ? 'Ends' : 'Ended', value: formatDay(project.deadline) }] : []),
        { label: 'Location', value: project.location.displayable_name },
        ...(project.staff_pick ? [{ label: 'Collection', value: 'Projects We Love' }] : []),
    ];

    const category = [project.category?.parent_name, project.category?.name].filter((name): name is string => Boolean(name));

    return {
        title: project.name,
        link: project.urls.web.project,
        description: renderDescription({ image: project.photo.full, imageAlt: project.name, blurb: project.blurb, facts }),
        pubDate: project.launched_at ? parseDate(project.launched_at * 1000) : undefined,
        author: project.creator?.name,
        category,
        image: project.photo.full,
    };
};

async function handler(ctx: Context): Promise<Data> {
    const { sort = 'magic', category } = ctx.req.param();
    if (!isSort(sort)) {
        throw new InvalidParameterError(`Unknown sort "${sort}". Use one of: ${Object.keys(sorts).join(', ')}.`);
    }
    const sortConfig = sorts[sort];
    const limit = getRouteLimit(ctx, 20);

    const req = requester();

    try {
        const resolved = category ? await request(req.get, category) : undefined;

        const query = new URLSearchParams(sortConfig.query);
        if (resolved) {
            query.set('category_id', String(resolved.id));
        }
        const link = `${rootUrl}/discover/advanced?${query}`;

        query.set('format', 'json');
        query.set('per_page', String(limit));
        const { status, body } = await req.get(`${rootUrl}/discover/advanced?${query}`);
        if (status !== 200) {
            throw new Error(`Kickstarter discover request failed with status ${status ?? 'unknown'}.`);
        }
        const { projects } = JSON.parse(body) as { projects: Project[] };

        return {
            title: `Kickstarter - ${resolved ? `${resolved.name} - ` : ''}${sortConfig.label}`,
            link,
            description: `${sortConfig.label} Kickstarter projects${resolved ? ` in ${resolved.name}` : ''}.`,
            image: 'https://www.kickstarter.com/favicon.ico',
            language: 'en',
            item: projects.map((project) => renderProject(project)),
        };
    } finally {
        await req.destroy();
    }
}
