import type { CheerioAPI } from 'cheerio';

import { config } from '@/config';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { formatDate, parseDate } from '@/utils/time';

export const parseSearchDate = (value: string, now = Temporal.Now.instant()): Temporal.Instant | undefined => {
    const today = formatDate(now, 'YYYY-MM-DD', 8);
    if (/^\d{2}:\d{2}$/.test(value)) {
        return parseDate(`${today}T${value}`, 8);
    }
    if (!/^\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) {
        return;
    }

    // Search results omit the year; a later month/day belongs to last year.
    const year = Number(today.slice(0, 4)) - Number(value.slice(0, 5) > today.slice(5));
    return parseDate(`${year}-${value}`, 8);
};

export const getHeaders = (): Record<string, string> => (config.smzdm.cookie ? { cookie: config.smzdm.cookie } : {});

// Article pages require a captcha unless the request has the device_id cookie, which the user page sets.
export const getCookie = (): Promise<string> | string =>
    config.smzdm.cookie ||
    cache.tryGet(
        'smzdm:cookie',
        async () => {
            const response = await ofetch.raw('https://www.smzdm.com/user/');
            return response.headers
                .getSetCookie()
                .map((c) => c.split(';', 1)[0])
                .join('; ');
        },
        config.cache.routeExpire,
        false
    );

export const getArticleContent = ($: CheerioAPI) => {
    const content = $('article.J_article');
    // src is a loading picture until the image scrolls into view.
    content.find('img[data-src]').each((_, element) => {
        const image = $(element);
        image.attr('src', image.attr('data-src')).removeAttr('data-src');
    });
    return content.html();
};
