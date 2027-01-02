import { load } from 'cheerio';
import { FetchError } from 'ofetch';
import pMap, { pMapSkip } from 'p-map';

import type { DataItem } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.cnbeta.com.tw';

const ProcessItems = (items: DataItem[], limit: number) =>
    pMap(
        items.slice(0, limit),
        async (item) => {
            try {
                return await cache.tryGet(item.link!, async () => {
                    const detailResponse = await got(item.link);

                    const content = load(detailResponse.data);

                    content('.topic, .article-topic, .article-global').remove();

                    item.description = content('.article-summary').html()! + content('.article-content').html()!;
                    item.author = content('header.title div.meta span.source').text();
                    item.pubDate ??= parseDate(content('.meta span').first().text(), 'YYYY年MM月DD日 HH:mm', 8);

                    return item;
                });
            } catch (error) {
                // the list shows new articles a few minutes before their pages stop answering 404
                if (error instanceof FetchError && error.statusCode === 404) {
                    return pMapSkip;
                }
                throw error;
            }
        },
        // the site answers 503 to parallel article requests
        { concurrency: 1 }
    );

export { ProcessItems, rootUrl };
