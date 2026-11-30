import type { DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

const apiUrl = 'https://api.devographics.com/graphql';
const rootUrl = 'https://www.devographics.com';
// API dates look like "May 12, 2026"
const dateFormat = 'MMMM D, YYYY';

// Enum values from Devographics/Monorepo shared/types/outlines.ts
const surveyPublished = 1;
const editionPreview = 1;
const editionOpen = 2;
const editionHidden = 4;
const resultsPublished = 3;

interface Edition {
    id: string;
    year: number;
    status: number;
    resultsStatus?: number;
    startedAt?: string;
    endedAt?: string;
    releasedAt?: string;
    resultsUrl?: string;
    imageUrl?: string;
    socialImageUrl?: string;
}

interface Survey {
    id: string;
    name: string;
    status: number;
    editions?: Edition[];
}

const surveysQuery = `{
    _metadata {
        surveys {
            id
            name
            status
            editions {
                id
                year
                status
                resultsStatus
                startedAt
                endedAt
                releasedAt
                resultsUrl
                imageUrl
                socialImageUrl
            }
        }
    }
}`;

const localeQuery = (surveyIds: string[]) => `{
    locale(localeId: en_US, contexts: [${surveyIds.join(', ')}]) {
        strings {
            key
            t
        }
    }
}`;

export const route: Route = {
    path: '/results',
    categories: ['programming'],
    view: ViewType.Articles,
    example: '/devographics/results',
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
            source: ['devographics.com/', 'www.devographics.com/'],
            target: '/results',
        },
        { source: ['stateofjs.com/'], target: '/results' },
        { source: ['stateofcss.com/'], target: '/results' },
        { source: ['stateofhtml.com/'], target: '/results' },
        { source: ['stateofreact.com/'], target: '/results' },
        { source: ['stateofdevs.com/'], target: '/results' },
        { source: ['stateofai.dev/'], target: '/results' },
    ],
    name: 'Survey Results',
    maintainers: ['Rjnishant530'],
    handler,
    url: 'devographics.com/',
    description: `One item per survey (State of JavaScript, CSS, HTML, React, Devs, AI, …) whose newest edition has its results published, linking to that edition's results site.

A survey whose newest edition is still open or awaiting results is left out until its results are published; the route does not fall back to the previous edition. The feed can therefore be empty between result releases.

Items use the results release date as \`pubDate\` when Devographics provides one.`,
};

async function handler() {
    const { data } = await ofetch<{ data: { _metadata: { surveys: Survey[] } } }>(apiUrl, {
        method: 'POST',
        body: { query: surveysQuery },
    });

    const latestEditions = data._metadata.surveys
        .filter((survey) => survey.status === surveyPublished)
        .map((survey) => {
            const [latest] = (survey.editions ?? []).filter((edition) => edition.status !== editionHidden).toSorted((a, b) => b.year - a.year);
            return { survey, edition: latest };
        })
        .filter(({ edition }) => edition && edition.status !== editionOpen && edition.status !== editionPreview && edition.resultsStatus === resultsPublished && edition.resultsUrl);

    const summaries = latestEditions.length ? await getSurveySummaries(latestEditions.map(({ survey }) => survey.id)) : {};

    const items: DataItem[] = latestEditions.map(({ survey, edition }) => {
        const resultsUrl = edition.resultsUrl as string;
        return {
            title: `${survey.name} ${edition.year}`,
            link: resultsUrl,
            description: renderDescription({
                image: edition.socialImageUrl ?? edition.imageUrl,
                surveyName: `${survey.name} ${edition.year}`,
                summary: summaries[survey.id],
                startedAt: edition.startedAt,
                endedAt: edition.endedAt,
                resultsUrl,
            }),
            pubDate: getReleaseDate(edition),
            category: [survey.name],
            image: edition.socialImageUrl ?? edition.imageUrl,
        };
    });

    return {
        title: 'Devographics Survey Results',
        link: rootUrl,
        description: 'Latest published results of the Devographics developer surveys',
        language: 'en' as const,
        item: items,
    };
}

async function getSurveySummaries(surveyIds: string[]) {
    const { data } = await ofetch<{ data: { locale: { strings: Array<{ key: string; t: string }> } } }>(apiUrl, {
        method: 'POST',
        body: { query: localeQuery(surveyIds) },
    });
    return Object.fromEntries(surveyIds.map((id) => [id, data.locale.strings.find((string) => string.key === `general.${id}.description`)?.t]));
}

// `releasedAt` is entered by hand and is sometimes wrong (e.g. a year before the survey closed); ignore it in that case
function getReleaseDate(edition: Edition) {
    if (!edition.releasedAt) {
        return;
    }
    const releasedAt = parseDate(edition.releasedAt, dateFormat);
    const endedAt = edition.endedAt ? parseDate(edition.endedAt, dateFormat) : undefined;
    if (releasedAt && endedAt && Temporal.Instant.compare(releasedAt, endedAt) < 0) {
        return;
    }
    return releasedAt;
}
