import { load } from 'cheerio';
import { FetchError } from 'ofetch';

import type { DataItem } from '@/types';
import got from '@/utils/got';

type NoticeItem = DataItem & { link: string };

export async function getNoticeContent(item: NoticeItem): Promise<NoticeItem> {
    let response;
    try {
        response = await got(item.link);
    } catch (error) {
        // a removed notice can stay in the list, keep the list item then
        if (error instanceof FetchError && error.statusCode === 404) {
            return item;
        }
        throw error;
    }
    const $ = load(response.body);
    const $content = $('.v_news_content');
    $content.find('style, .vsbcontent_end').remove();

    return {
        ...item,
        description: $content.html()!,
    };
}
