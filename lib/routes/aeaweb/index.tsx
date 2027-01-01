import { load } from 'cheerio';
import { renderToString } from 'hono/jsx/dom/server';
import { FetchError } from 'ofetch';

import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/:id',
    categories: ['journal'],
    example: '/aeaweb/aer',
    parameters: { id: 'Journal id, can be found in URL' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: true,
    },
    radar: [
        {
            source: ['aeaweb.org/journals/:id', 'aeaweb.org/'],
        },
    ],
    name: 'Journal',
    maintainers: ['nczitzk'],
    handler,
    description: `The URL of the journal [American Economic Review](https://www.aeaweb.org/journals/aer) is \`https://www.aeaweb.org/journals/aer\`, where \`aer\` is the id of the journal, so the route for this journal is \`/aeaweb/aer\`.

::: tip
More jounals can be found in [AEA Journals](https://www.aeaweb.org/journals).
:::`,
};

async function handler(ctx) {
    const id = ctx.req.param('id');

    const rootUrl = 'https://www.aeaweb.org';
    const currentUrl = `${rootUrl}/journals/${id}`;

    let response = await got({
        method: 'get',
        url: currentUrl,
    });

    let $ = load(response.data);

    $('.read-more').remove();

    const journalId = $('input[name="journal"]').attr('value');

    const title = $('.journal-title-url h1').text();
    const description = $('.intro-copy').text();
    const searchUrl = `${rootUrl}/journals/search-results?journal=${journalId}&ArticleSearch[current]=1`;

    response = await got({
        method: 'get',
        url: searchUrl,
    });

    $ = load(response.data);

    const items = $('h4.title a')
        .toArray()
        .map((item): DataItem => {
            const $item = $(item);

            return {
                title: '',
                link: `${rootUrl}${$item.attr('href')!.split('&', 1)[0]}`,
            };
        });

    const details = await Promise.all(
        items.map(async (item) => {
            const detail = cache.tryGet(item.link!, async () => {
                const detailResponse = await got({
                    method: 'get',
                    url: item.link,
                });

                const content = load(detailResponse.data);

                item.doi = content('meta[name="citation_doi"]').attr('content');

                item.guid = item.doi;
                item.title = content('meta[name="citation_title"]').attr('content')!;
                item.author = content('.author')
                    .toArray()
                    .map((author) => ({ name: content(author).text().trim() }))
                    .filter((author) => author.name);
                item.pubDate = parseDate(content('meta[name="citation_publication_date"]').attr('content')!, 'YYYY/MM');
                item.description = renderToString(
                    <AeawebDescription
                        description={content('meta[name="twitter:description"]')
                            .attr('content')!
                            .replace(/\(\w+ \d+\)( - )?/, '')}
                    />
                );

                return item;
            });

            // JEL can list articles whose detail pages are missing. Never cache a 404.
            try {
                return await detail;
            } catch (error) {
                if (id === 'jel' && error instanceof FetchError && error.statusCode === 404) {
                    return null;
                }
                throw error;
            }
        })
    );

    const articles = details.filter((item) => item !== null);
    if (details.length && !articles.length) {
        throw new Error('All JEL article pages returned HTTP 404');
    }

    return {
        title,
        description,
        link: currentUrl,
        item: articles,
        language: $('html').attr('lang') as Language,
    };
}

const AeawebDescription = ({ description }: { description?: string }) => (description ? <p>{description}</p> : null);
