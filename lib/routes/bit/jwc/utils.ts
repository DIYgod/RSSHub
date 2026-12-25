import { load } from 'cheerio';
import { FetchError } from 'ofetch';

import got from '@/utils/got';
import { parseDate } from '@/utils/time';

async function loadContent(item) {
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
    const $ = load(response.data);

    item.description = $('.gp-content').html();

    return item;
}

const processFeed = (list, caches) => {
    const host = 'https://jwb.bit.edu.cn/tzgg/index.htm';

    return Promise.all(
        list.map((item) => {
            const $ = load(item);

            const $title = $('a');
            const itemUrl = new URL($title.attr('href')!, host).href;

            const single = {
                title: $title.find('.title .gp-ellipsis').text(),
                link: itemUrl,
                author: '教务部',
                pubDate: parseDate($('.date').text(), 'YYYY-MM-DD', 8),
            };

            return caches.tryGet(single.link, () => loadContent(single));
        })
    );
};

export default { processFeed };
