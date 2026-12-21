import { load } from 'cheerio';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/blog',
    categories: ['finance'],
    example: '/nano/blog',
    radar: [
        {
            source: ['nano.org/en/blog', 'nano.org/blog'],
        },
    ],
    name: 'Blog',
    maintainers: ['dhyabi2'],
    handler,
    url: 'nano.org/en/blog',
};

async function handler() {
    const baseUrl = 'https://nano.org/en/';
    const link = `${baseUrl}blog`;

    const response = await ofetch(link);
    const $ = load(response);

    const items = $('a.post-card')
        .toArray()
        .map((element) => {
            const item = $(element);
            // "Colin LeMahieu · 22 February 2023"
            const meta = item.find('p.post-meta').text().split('·');
            const date = meta.at(-1)?.trim();

            return {
                title: item.find('h2').text().trim(),
                link: new URL(item.attr('href') ?? '', baseUrl).href,
                description: item.find('p.post-summary').text().trim(),
                author: meta.length > 1 ? meta[0].trim() : undefined,
                category: item.find('span.post-cat').text().trim() || undefined,
                pubDate: date ? parseDate(date, 'D MMMM YYYY') : undefined,
            };
        });

    return {
        title: 'Nano Blog',
        description: 'Articles from the Nano (XNO) blog at nano.org',
        language: 'en' as const,
        link,
        item: items,
    };
}
