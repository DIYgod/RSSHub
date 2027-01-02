import { load } from 'cheerio';

import { config } from '@/config';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

import { renderArticle } from './templates/article';
import { renderWork } from './templates/work';

class VerificationError extends Error {}

const extractArticle = (data) => (data.editorJson ? renderArticle(JSON.parse(data.editorJson).doc) : data.summary + data.memo);

const getDetail = async (link: string, cover: string) => {
    try {
        return await cache.tryGet(
            `zcool:detail:${link}`,
            async () => {
                const { data: response } = await got(link);
                const nextData = load(response)('script#__NEXT_DATA__').text();
                if (!nextData) {
                    throw new VerificationError(`Browser verification required at ${link}`);
                }
                const { data } = JSON.parse(nextData).props.pageProps;
                return {
                    description: link.startsWith('https://www.zcool.com.cn/article/') ? extractArticle(data) : renderWork(data),
                    ...(data.publishTime && { pubDate: parseDate(data.publishTime, 'x') }),
                };
            },
            config.cache.contentExpire,
            // The signed addresses of the images stop working after two days
            false
        );
    } catch (error) {
        if (error instanceof VerificationError) {
            return { description: renderWork({ productImages: [{ urlBig: cover }] }) };
        }
        throw error;
    }
};

export { getDetail };
