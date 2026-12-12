import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';

import type { AuthorResponse, LiteratureResponse } from './types';
import { baseUrl, literatureFields, parseLiterature } from './utils';

export const route: Route = {
    path: '/authors/:id',
    example: '/inspirehep/authors/1696909',
    parameters: { id: 'Author ID' },
    name: 'Author Search',
    maintainers: ['TonyRL'],
    radar: [
        {
            source: ['inspirehep.net/authors/:id'],
        },
    ],
    handler,
};

const getAuthorById = (id: string) =>
    cache.tryGet(`inspirehep:author:${id}`, () =>
        ofetch<AuthorResponse>(`${baseUrl}/api/authors/${id}`, {
            headers: {
                accept: 'application/vnd+inspire.record.ui+json',
            },
            parseResponse: JSON.parse,
        })
    );

async function handler(ctx) {
    const id = ctx.req.param('id');
    const limit = getRouteLimit(ctx, 25);

    const authorInfo = await getAuthorById(id);
    const response = await ofetch<LiteratureResponse>(`${baseUrl}/api/literature`, {
        query: {
            sort: 'mostrecent',
            size: limit,
            page: 1,
            search_type: 'hep-author-publication',
            author: authorInfo.metadata.facet_author_name,
            fields: literatureFields,
        },
    });

    const items = parseLiterature(response.hits.hits);

    return {
        title: `${authorInfo.metadata.name.preferred_name || authorInfo.metadata.name.value} - INSPIRE`,
        link: `${baseUrl}/authors/${id}`,
        item: items,
    };
}
