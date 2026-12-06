import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import cache from '@/utils/cache';
import { getRouteLimit } from '@/utils/route-limit';

import { getDetails, getSimple, getTagId, getTorrents } from './util';

const supportedKeys = new Set(['parody', 'character', 'tag', 'artist', 'group', 'language', 'category']);

export const route: Route = {
    path: '/index/:key/:keyword/:mode?',
    example: '/nhentai/index/language/chinese',
    parameters: {
        key: 'Filter term, can be: `parody`, `character`, `tag`, `artist`, `group`, `language` or `category`',
        keyword: 'Filter value',
        mode: 'mode, `simple` to only show cover, `detail` to show all pages, `torrent` to include Magnet URI, need login, refer to [Route-specific Configurations](https://docs.rsshub.app/deploy/config#route-specific-configurations), default to `simple`',
    },
    features: {
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: true,
        nsfw: true,
    },
    radar: [
        {
            source: ['nhentai.net/:key/:keyword'],
            target: '/index/:key/:keyword',
        },
    ],
    name: 'Filter',
    maintainers: ['MegrezZhu', 'hoilc', 'pseudoyu'],
    handler,
};

async function handler(ctx) {
    const { key, keyword, mode } = ctx.req.param();

    if (!supportedKeys.has(key)) {
        throw new InvalidParameterError('Unsupported key');
    }

    const slug = keyword.toLowerCase().replace(' ', '-');
    const url = `https://nhentai.net/${key}/${slug}/`;

    const simples = await getSimple(`/galleries/tagged?tag_id=${await getTagId(key, slug)}`);

    const limit = getRouteLimit(ctx, 5);
    let items = simples;
    if (mode === 'detail') {
        items = await getDetails(cache, simples, limit);
    } else if (mode === 'torrent') {
        items = await getTorrents(cache, simples, limit);
    }

    return {
        title: `nhentai - ${key} - ${keyword}`,
        link: url,
        description: 'hentai',
        item: items,
    };
}
