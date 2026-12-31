import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: ['/:language/:domain?', '/scripts/sort/:sort/:language?'],
    categories: ['program-update'],
    example: '/greasyfork/en/google.com',
    parameters: {
        language: "language, located on the top right corner of Greasy Fork's search page, set to `all` for including all languages",
        domain: "the script's target domain",
        sort: 'Sorting mode from the table below; defaults to updated',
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
            source: ['greasyfork.org/:language', 'greasyfork.org/:language/scripts/by-site/:domain?'],
        },
    ],
    name: 'Script Update',
    maintainers: ['imlonghao', 'miles170'],
    handler,
    description: `| Sort           | Description    |
| -------------- | -------------- |
| today          | Daily installs |
| total_installs | Total installs |
| ratings        | Ratings        |
| created        | Created date   |
| updated        | Updated date   |
| name           | Name           |`,
};

async function handler(ctx) {
    const language = ctx.req.param('language') === 'all' ? 'zh-CN' : ctx.req.param('language') || 'zh-CN';
    const domain = ctx.req.param('domain');
    const filter_locale = ctx.req.param('language') === 'all' ? 0 : 1;
    const sort = ctx.req.param('sort') ?? 'updated';
    const path = `${language}/scripts${domain ? `/by-site/${domain}` : ''}`;

    // The sorted web pages are behind a Cloudflare challenge, but the official JSON API is not
    const scripts = await ofetch(`https://api.greasyfork.org/${path}.json`, {
        query: {
            filter_locale,
            sort,
        },
    });

    return {
        title: `${domain ? `User scripts for ${domain}` : 'User scripts'} - Greasy Fork`,
        link: `https://greasyfork.org/${path}`,
        item: scripts.map((script) => ({
            title: script.name,
            description: script.description,
            // Keep the language prefix of the web page links, because the link is also the guid
            link: `https://greasyfork.org/${language}${new URL(script.url).pathname}`,
            pubDate: parseDate(script.created_at),
            updated: parseDate(script.code_updated_at),
            author: script.users.map((user) => user.name).join(', '),
        })),
    };
}
