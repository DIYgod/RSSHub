import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';

import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/parse-date';

const rootUrl = 'https://docs.easylife365.cloud';
const changelogPathPattern = /^\/changelogs\/\d{4}\/\d{2}\/\d{2}\/([^/]+)\/[^/]+\/?$/;

const productMap: Record<string, string> = {
    collab: 'Collaboration',
    identity: 'Identity',
    mail: 'Mail',
    meet: 'Meet',
    tipster: 'Tipster',
};

function getProductFromLink(link: string) {
    const match = new URL(link).pathname.match(changelogPathPattern);
    if (!match) {
        return '';
    }

    return productMap[match[1]] ?? match[1];
}

function parseDateFromLink(link: string) {
    const match = link.match(/\/changelogs\/(\d{4})\/(\d{2})\/(\d{2})\//);
    return match ? parseDate(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`) : undefined;
}

// Turns the Docusaurus post body into clean, self-contained HTML for feed readers.
function getDescription($: CheerioAPI, link: string) {
    const body = $('#__blog-post-container').first();
    if (!body.length) {
        return '';
    }

    body.find('a.hash-link').remove();
    body.find('[class]').removeAttr('class');
    body.find('img').removeAttr('decoding').removeAttr('loading');
    body.find('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) {
            $(el).attr('href', new URL(href, link).toString());
        }
    });
    body.find('img[src]').each((_, el) => {
        const src = $(el).attr('src');
        if (src) {
            $(el).attr('src', new URL(src, link).toString());
        }
    });

    const availability = $('.product-intro li')
        .toArray()
        .map((el) => $(el).text().trim())
        .filter(Boolean);
    const availabilityHtml = availability.length ? `<p><em>${availability.join(' · ')}</em></p>` : '';

    return `${availabilityHtml}${body.html()?.trim() ?? ''}`;
}

export const route = {
    path: '/changelogs',
    name: 'Changelogs',
    categories: ['program-update'],
    example: '/easylife365/changelogs',
    maintainers: ['dein-github-name'],
    handler: async () => {
        const currentUrl = `${rootUrl}/changelogs`;

        const response = await got(currentUrl);
        const $ = load(response.data);

        const links = [
            ...new Set(
                $('a[href*="/changelogs/"]')
                    .toArray()
                    .map((el) => $(el).attr('href'))
                    .filter((href): href is string => typeof href === 'string' && href.length > 0)
                    .map((href) => new URL(href, rootUrl))
                    .filter((url) => url.origin === rootUrl && changelogPathPattern.test(url.pathname))
                    .map((url) => `${url.origin}${url.pathname.replace(/\/$/, '')}`)
            ),
        ];

        const item = await Promise.all(
            links.map((link) =>
                cache.tryGet(link, async () => {
                    const detailResponse = await got(link);
                    const detail$ = load(detailResponse.data);

                    const rawTitle = detail$('main h1').first().text().trim() || detail$('title').first().text().trim() || link.split('/').at(-1) || 'Untitled';
                    const product = getProductFromLink(link);
                    const datetime = detail$('main time[datetime]').first().attr('datetime');

                    return {
                        title: product ? `${product}: ${rawTitle}` : rawTitle,
                        link,
                        description: getDescription(detail$, link),
                        pubDate: datetime ? parseDate(datetime) : parseDateFromLink(link),
                    };
                })
            )
        );

        return {
            title: 'EasyLife 365 Changelogs',
            link: currentUrl,
            item,
        };
    },
};
