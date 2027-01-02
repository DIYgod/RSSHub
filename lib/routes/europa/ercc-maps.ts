import type { Context } from 'hono';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/ercc/maps',
    categories: ['forecast'],
    example: '/europa/ercc/maps',
    radar: [
        {
            source: ['erccportal.jrc.ec.europa.eu/ECHO-Products/Maps'],
        },
    ],
    name: 'ERCC Maps',
    maintainers: ['TonyRL'],
    handler,
    url: 'erccportal.jrc.ec.europa.eu/ECHO-Products/Maps',
};

interface NamedEntity {
    Name: string;
}

interface ErccMap {
    ContentItemId: number;
    Title: string;
    Description: string;
    PublishedOnDate: string | null;
    MapOf: string;
    Country: NamedEntity | null;
    Countries: NamedEntity[];
    EventTypes: NamedEntity[];
    ImageWebPath: string;
}

async function handler(ctx: Context) {
    const baseUrl = 'https://erccportal.jrc.ec.europa.eu';
    const link = `${baseUrl}/ECHO-Products/Maps`;

    const response = await ofetch<{ Items: ErccMap[] }>(`${baseUrl}/API/ERCC/Maps/GetPagedItems`, {
        headers: {
            Accept: 'application/json',
        },
        query: {
            ItemsCurrentPageIndex: 1,
            ItemsPageSize: ctx.req.query('limit') ?? 10,
        },
    });

    const items = response.Items.map((item) => ({
        title: item.Title,
        description: `${item.Description}<img src="${item.ImageWebPath}">`,
        link: `${link}#/maps/${item.ContentItemId}`,
        pubDate: parseDate(item.PublishedOnDate ?? item.MapOf, undefined, 'CET'),
        category: [...item.EventTypes, ...item.Countries, ...(item.Country ? [item.Country] : [])].map((entity) => entity.Name),
    }));

    return {
        title: 'ERCC Maps',
        description: 'Maps of the Emergency Response Coordination Centre (ERCC)',
        link: `${link}#/maps?pageIndex=1`,
        language: 'en' as const,
        image: `${baseUrl}/favicon.ico`,
        item: items,
    };
}
