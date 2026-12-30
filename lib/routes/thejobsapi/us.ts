import { escapeText } from 'entities';
import type { Context } from 'hono';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

interface Job {
    title: string;
    organization: string;
    locations?: Array<{ label?: string | null }>;
    employment_types?: string[];
    url: string;
    posted_at: string | null;
    description_text: string;
}

export const route: Route = {
    path: '/us',
    name: 'Daily US jobs feed',
    example: '/thejobsapi/us',
    categories: ['other'],
    maintainers: ['codeser'],
    description: 'Up to 100 US job postings, refreshed daily. No API key is required.',
    handler,
};

async function handler(ctx: Context) {
    const limit = Math.min(getRouteLimit(ctx, 100), 100);
    const { jobs } = await ofetch<{ jobs: Job[] }>('https://api.thejobsapi.com/v1/demo/jobs', { query: { limit }, retry: 0 });
    return {
        title: 'The Jobs API - Daily US jobs feed',
        link: 'https://thejobsapi.com/',
        item: jobs.map((job) => ({
            title: [job.title, ...(job.locations ?? []).map((location) => location.label)].filter(Boolean).join(' — '),
            author: job.organization,
            category: job.employment_types,
            link: job.url,
            description: escapeText(job.description_text).replaceAll('\n', '<br>'),
            pubDate: job.posted_at ? parseDate(job.posted_at) : undefined,
        })),
    };
}
