import { load } from 'cheerio';

import { config } from '@/config';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

export async function getNotifByPage(url): Promise<Array<{ title: string; link: string; pubDate: Temporal.Instant | undefined; description: string }>> {
    const pageUrl: string = url;

    const response = await got.get(pageUrl, {
        headers: {
            'User-Agent': config.ua,
        },
    });

    const html = response.body;
    const $ = load(html);

    const notifListElements = $('.post-loop .post-item');

    return notifListElements.toArray().map((Element) => {
        const aTag = $(Element).find('.post-title a');
        const time = `${$(Element).find('.post-date-month').text()}.${$(Element).find('.post-date-day').text()}`;

        return {
            title: aTag.text(),
            link: new URL(aTag.attr('href')!, pageUrl).href,
            pubDate: parseDate(time, 'YYYY.MM.DD', 8),
            // many news items lead to WeChat articles, whose text is not on this site
            description: $(Element).find('.post-excerpt').text(),
        };
    });
}

export async function getArticle(articleUrl: string) {
    // only follow links on the site itself
    if (isOnSite(articleUrl, 'sem.tongji.edu.cn') && new URL(articleUrl).pathname.startsWith('/semch')) {
        // console.log(articleUrl);

        try {
            const response = await got.get(articleUrl, {
                headers: {
                    'User-Agent': config.ua,
                },
            });

            const html = response.body;
            const $ = load(html);

            const content = $('.article-body .post_content');
            // some notices are only a PDF file, which a script draws into an empty element
            const pdfUrl = content
                .find('script')
                .text()
                .match(/const url='([^']+)'/)?.[1];
            if (pdfUrl) {
                content.find('#pdf-container').append($('<a>').attr('href', pdfUrl).text(pdfUrl.split('/').pop()!));
            }
            return { description: content.html() };
        } catch {
            // console.error(error);
        }
    }

    return {};
}
