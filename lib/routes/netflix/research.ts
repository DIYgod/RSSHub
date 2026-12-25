import { load } from 'cheerio';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/research',
    categories: ['new-media'],
    example: '/netflix/research',
    radar: [
        {
            source: ['research.netflix.com/archive', 'research.netflix.com'],
        },
    ],
    name: 'Research',
    maintainers: ['TonyRL'],
    handler,
    url: 'research.netflix.com/',
};

async function handler() {
    const baseUrl = 'https://research.netflix.com';
    const link = `${baseUrl}/archive`;
    const response = await ofetch(link);

    const $ = load(response);
    const nextData = JSON.parse($('#__NEXT_DATA__').text());

    const list = Object.values<any>(nextData.props.pageProps.content.Archive.data).flatMap((collection) => collection.items);

    const seen = new Set();
    const items = list
        .filter((item) => {
            if (!item.link || seen.has(item.link)) {
                return false;
            }
            seen.add(item.link);
            return true;
        })
        .map((item) => ({
            title: item.title,
            description: item.description,
            link: item.link,
            guid: item.link,
            pubDate: item.date ? parseDate(item.date) : undefined,
            category: item.tags,
            image: item.image?.url,
        }));

    return {
        title: $('head title').text(),
        link,
        image: `${baseUrl}/favicon.ico`,
        item: items,
    };
}
