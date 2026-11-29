import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { LibraryBlock } from './templates/library';
import { renderLibrary } from './templates/library';
import type { Media, Relation } from './utils';
import { apiUrl, flatten, getMediaUrl, rootUrl } from './utils';

interface Report {
    Title: string;
    slug: string;
    publishedAt?: string | null;
    Thumbnail?: Media;
    Document?: Media;
    rooms?: Relation<{ Name: string }>;
    tags?: Relation<{ Title: string }>;
    content?: LibraryBlock[];
}

interface Section {
    title?: string | null;
    subtitle?: string | null;
    reports?: { data: Array<{ attributes: Report }> };
}

// Route parameter value => field of the library-home API, in the order the sections appear on the page
const sections = {
    latest: 'LatestReports',
    featured: 'featured',
} as const;

const reportPopulate = {
    populate: {
        reports: {
            fields: ['Title', 'slug', 'publishedAt'],
            populate: {
                Thumbnail: { fields: ['url'] },
                Document: { fields: ['url', 'mime', 'size'] },
                rooms: { fields: ['Name'] },
                tags: { fields: ['Title'] },
                content: { populate: '*' },
            },
        },
    },
};

// The first line of a credit such as "Author"; later lines hold edition notes, which stay in the description
const getAttribute = (blocks: LibraryBlock[], title: RegExp) => {
    for (const block of blocks) {
        if (!(block.__component === 'library.attributes' && title.test(block.AttributeTitle ?? ''))) {
            continue;
        }

        const firstLine = block.AttributeText?.trim().split('\n', 1)[0].trim();
        if (firstLine) {
            return firstLine;
        }
    }
};

const toItem = (report: Report): DataItem => {
    const image = getMediaUrl(report.Thumbnail);
    const document = report.Document?.data?.attributes;
    const documentUrl = getMediaUrl(report.Document);
    const blocks = report.content ?? [];
    const author = getAttribute(blocks, /^authors?$/i) ?? getAttribute(blocks, /^editors?$/i);
    const category = [...(report.rooms?.data.map((entry) => entry.attributes.Name) ?? []), ...(report.tags?.data.map((entry) => entry.attributes.Title) ?? [])].filter(
        (name, index, names) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index
    );

    return {
        title: report.Title,
        link: `${rootUrl}/library/resource/${report.slug}`,
        description: renderLibrary({ image, title: report.Title, blocks, document: documentUrl, author }),
        pubDate: report.publishedAt ? parseDate(report.publishedAt) : undefined,
        author,
        category: category.length ? category : undefined,
        image,
        ...(documentUrl &&
            document?.mime === 'application/pdf' && {
                enclosure_url: documentUrl,
                enclosure_type: document.mime,
                // Strapi reports file sizes in kilobytes
                enclosure_length: document.size ? Math.round(document.size * 1000) : undefined,
            }),
    };
};

export const route: Route = {
    path: '/library/:section?',
    name: 'Library',
    url: 'ruralindiaonline.org/library',
    example: '/ruralindiaonline/library/latest',
    parameters: {
        section: {
            description: 'Section of the library home page',
            default: 'latest',
            options: [
                { value: 'latest', label: 'New to the Library' },
                { value: 'featured', label: 'Featured' },
            ],
        },
    },
    description:
        "Reports from the PARI Library home page: `latest` is the 'New to the Library' shelf and `featured` is the curated 'Featured' collection. Each item includes the cover, the report's credits, PARI's summary and highlights, and the PDF as an enclosure.",
    categories: ['new-media'],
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
            source: ['ruralindiaonline.org/library'],
            target: '/library/latest',
        },
    ],
    view: ViewType.Articles,
    handler,
};

async function handler(ctx: Context): Promise<Data> {
    const section = ctx.req.param('section') ?? 'latest';
    if (!Object.hasOwn(sections, section)) {
        throw new InvalidParameterError(`Unknown library section "${section}". Use one of: ${Object.keys(sections).join(', ')}.`);
    }
    const field = sections[section as keyof typeof sections];

    const response = await ofetch<{ data: { attributes: Record<string, Section | undefined> } }>(`${apiUrl}/library-home`, {
        query: flatten({ [field]: reportPopulate }, 'populate', { locale: 'en' }),
    });
    const data = response.data.attributes[field];

    const seen = new Set<string>();
    const items = (data?.reports?.data ?? [])
        .map((entry) => toItem(entry.attributes))
        .filter((item) => {
            if (seen.has(item.link!)) {
                return false;
            }
            seen.add(item.link!);
            return true;
        })
        .slice(0, getRouteLimit(ctx, 20));

    const heading = section === 'latest' ? 'New to the Library' : [data?.title, data?.subtitle].filter(Boolean).join(': ') || 'Featured';

    return {
        title: `${heading} - PARI Library`,
        description: "Reports from the PARI Library, a free archive of reports on rural India from People's Archive of Rural India",
        link: `${rootUrl}/library`,
        language: 'en',
        item: items,
    };
}
