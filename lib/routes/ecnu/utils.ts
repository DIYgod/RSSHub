import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem } from '@/types';
import { replacePlayers } from '@/utils/sudy-cms';

export const fetchItems = <T extends DataItem>(items: T[], mapper: (item: T) => Promise<T>): Promise<T[]> =>
    pMap(
        items,
        async (item) => {
            const { title, link, pubDate } = item;
            const result = await mapper(item);
            const $ = load(result.description ?? '', null, false);
            replacePlayers($);
            return { ...result, title, link, pubDate: pubDate ?? result.pubDate, description: $.html() };
        },
        { concurrency: 3 }
    );
