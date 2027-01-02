import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';

import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const rootUrl = 'https://www.hotukdeals.com';

const typePaths = {
    Deal: 'deals',
    Voucher: 'vouchers',
    Discussion: 'discussions',
};

interface Thread {
    threadId: string;
    titleSlug: string;
    title: string;
    type: keyof typeof typePaths;
    publishedAt: number;
    merchant?: { merchantName: string };
    mainImage?: { path: string; name: string };
    user?: { username: string };
}

interface ThreadDetail {
    threadDetails?: { preparedHtmlDescription?: string };
    groups?: Array<{ threadGroupName: string }>;
}

const getImage = (mainImage: Thread['mainImage']) => (mainImage ? `https://images.hotukdeals.com/${mainImage.path}/${mainImage.name}/${mainImage.name}.jpg` : undefined);

const getThreadDetail = async (link: string) => {
    const response = await ofetch(link);
    const $ = load(response);
    const script = $('script:contains("__INITIAL_STATE__")').text();
    const state = script.match(/__INITIAL_STATE__\s*=\s*(\{.*\});/)?.[1];
    if (!state) {
        throw new Error(`No __INITIAL_STATE__ found on ${link}`);
    }
    const { threadDetail } = JSON.parse(state) as { threadDetail: ThreadDetail };
    return threadDetail;
};

export const getItems = ($: CheerioAPI) => {
    const threads = $('[data-vue3]')
        .toArray()
        .map((element) => JSON.parse($(element).attr('data-vue3') ?? '{}'))
        .filter((data) => data.name === 'ThreadMainListItemNormalizer')
        .map((data) => data.props.thread as Thread);

    return Promise.all(
        threads.map((thread) => {
            const itemLink = `${rootUrl}/${typePaths[thread.type] ?? 'deals'}/${thread.titleSlug}-${thread.threadId}`;
            const image = getImage(thread.mainImage);

            return cache.tryGet(itemLink, async () => {
                const threadDetail = await getThreadDetail(itemLink);
                const category = [...(threadDetail.groups ?? []).map((group) => group.threadGroupName), ...(thread.merchant?.merchantName ? [thread.merchant.merchantName] : [])];

                return {
                    title: thread.title,
                    link: itemLink,
                    description: (image ? `<img src="${image}"><br>` : '') + (threadDetail.threadDetails?.preparedHtmlDescription ?? ''),
                    pubDate: parseDate(thread.publishedAt, 'X'),
                    author: thread.user?.username,
                    category,
                    image,
                };
            });
        })
    );
};
