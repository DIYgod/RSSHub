import xxhash from 'xxhash-wasm';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/journals/:name',
    categories: ['journal'],
    example: '/cnki/journals/LKGP',
    parameters: { name: '期刊缩写，可以在网址中得到' },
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
            source: ['navi.cnki.net/knavi/journals/:name/detail'],
        },
    ],
    name: '期刊',
    maintainers: ['Fatpandac', 'Derekmini', 'pseudoyu'],
    handler,
};

async function handler(ctx): Promise<Data> {
    const name = ctx.req.param('name').toUpperCase();
    if (!/^[A-Z0-9_-]+$/.test(name)) {
        throw new InvalidParameterError('Use the journal code from the CNKI journal URL.');
    }

    const xxh = await xxhash();
    let feed: Awaited<ReturnType<typeof parser.parseString>>;
    try {
        feed = await Promise.any(
            [`https://rss.cnki.net/knavi/rss/${name}`, `https://oversea.cnki.net/knavi/rss/${name}?uniplatform=OVERSEA&language=CHS`].map(async (url) => {
                const xml = await ofetch(url);
                return parser.parseString(xml);
            })
        );
    } catch (error) {
        throw new Error(`No CNKI RSS feed is available for journal ${name}. Check the journal code in the CNKI journal URL.`, { cause: error });
    }

    return {
        title: feed.title!,
        link: feed.link,
        description: feed.description,
        language: feed.language,
        item: feed.items.map((item) => {
            const authors = item.creator
                ?.split(';')
                .map((author) => author.trim())
                .filter(Boolean);
            const pubDate = parseDate(item.pubDate!);

            return {
                title: item.title!,
                description: item.content,
                link: item.link,
                author: authors?.map((author) => ({ name: author })),
                pubDate,
                guid: `cnki:${name}:${xxh.h64ToString(JSON.stringify([item.title, authors, pubDate]))}`,
            };
        }),
    };
}
