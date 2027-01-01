import { load } from 'cheerio';
import { renderToString } from 'hono/jsx/dom/server';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import { journalFeed } from '@/utils/journal-feed';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://academic.oup.com';

export const route: Route = {
    path: '/journals/:name',
    categories: ['journal'],
    example: '/oup/journals/adaptation',
    parameters: { name: 'short name for a journal, can be found in URL' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['academic.oup.com/', 'academic.oup.com/:name/issue'],
        },
    ],
    name: 'Oxford Academic - Journal',
    maintainers: ['Fatpandac'],
    handler,
    url: 'academic.oup.com/',
};

async function handler(ctx) {
    const name = ctx.req.param('name');
    if (!/^[\w-]+$/.test(name)) {
        throw new InvalidParameterError('Use the journal name from its Oxford Academic URL.');
    }
    const url = `${rootUrl}/${name}/issue`;

    const feed = currentIssueFeeds.get(name.toLowerCase());
    if (!feed) {
        return htmlIssue(name, url);
    }
    try {
        const issue = await htmlIssue(name, url);
        if (issue.item.length) {
            return issue;
        }
    } catch {
        // The public publisher feed can still serve the issue when article pages are unavailable.
    }
    return journalFeed(`${rootUrl}/rss/site_${feed}.xml`, url);
}

// The publisher assigns separate numeric site and feed IDs to each current issue.
const currentIssueFeeds = new Map([
    ['qje', '5504/3365'],
    ['rfs', '5511/3372'],
    ['restud', '5508/3369'],
]);

async function htmlIssue(name: string, url: string) {
    const response = await ofetch.raw(url, currentIssueFeeds.has(name.toLowerCase()) ? { retry: 0 } : {});
    const cookies = response.headers
        .getSetCookie()
        .map((item) => item.split(';', 1)[0])
        .join(';');
    const $ = load(response._data);
    const list = $('div.al-article-items')
        .toArray()
        .flatMap((item): DataItem[] => {
            const anchor = $(item).find('a.at-articleLink').first();
            const href = anchor.attr('href');
            if (!href || !URL.canParse(href, rootUrl)) {
                return [];
            }
            const link = new URL(href, rootUrl);
            if (link.origin !== rootUrl || link.username || link.password) {
                return [];
            }
            return [{ title: anchor.text(), link: link.href }];
        });

    const items = await Promise.all(
        list.map((item) =>
            cache.tryGet('oup:article:v2:' + item.link, async () => {
                const detailResponse = await ofetch(item.link!, {
                    headers: {
                        Cookie: cookies,
                    },
                });
                const $ = load(detailResponse);

                item.author = $('.al-authors-list button')
                    .toArray()
                    .map((button) => ({ name: $(button).text().trim() }))
                    .filter((author) => author.name);
                item.doi = $('meta[name="citation_doi"]').attr('content');
                const abstract = $('section.abstract > p.chapter-para').text();
                item.description =
                    abstract &&
                    renderToString(
                        <>
                            <h2>Abstract</h2>
                            <p>{abstract}</p>
                        </>
                    );
                const date = $('meta[name="citation_publication_date"]').attr('content') || $('div.citation-date').text();
                item.pubDate = date ? parseDate(date) : undefined;
                item.category = $('div.kwd-group > a')
                    .toArray()
                    .map((item) => $(item).text());

                return item;
            })
        )
    );

    return {
        title: `OUP - ${name}`,
        link: url,
        item: items,
        language: $('html').attr('lang') as Language,
    };
}
