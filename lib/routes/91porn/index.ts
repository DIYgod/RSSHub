import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

import { renderIndexDescription } from './templates/index';
import { domainValidation, isSiteLink } from './utils';

export const route: Route = {
    path: '/:lang?',
    categories: ['multimedia'],
    example: '/91porn',
    parameters: { lang: 'Language, see below, `en_US` by default ' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: true,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
        nsfw: true,
    },
    radar: [
        {
            source: ['91porn.com/index.php'],
            target: '',
        },
    ],
    name: 'Hot Video Today',
    maintainers: ['TonyRL'],
    handler,
    url: '91porn.com/index.php',
    description: `| English | 简体中文 | 繁體中文 |
| ------- | -------- | -------- |
| en_US   | cn_CN    | zh_ZH    |`,
};

async function handler(ctx) {
    const { domain = '91porn.com' } = ctx.req.query();
    const siteUrl = `https://${domain}/index.php`;
    const { lang = 'en_US' } = ctx.req.param();
    domainValidation(domain);

    const response = await got.post(siteUrl, {
        form: {
            session_language: lang,
        },
        headers: {
            referer: siteUrl,
        },
    });

    const $ = load(response.data);

    let items = $('.row .well')
        .toArray()
        .map((item): DataItem & { poster?: string } => {
            const $item = $(item);
            const link = new URL($item.find('a').attr('href')!, siteUrl);
            return {
                title: $item.find('.video-title').text(),
                link: link.href,
                // the link carries a token that changes on every request
                guid: `91porn:${link.searchParams.get('viewkey')}`,
                poster: $item.find('.img-responsive').attr('src'),
            };
        })
        .filter((item) => isSiteLink(item.link!, domain));

    items = await Promise.all(
        items.map((item) =>
            cache.tryGet(`91porn:${lang}:${new URL(item.link!).searchParams.get('viewkey')}:${domain}`, async () => {
                const { data } = await got(item.link);
                const $ = load(data);

                item.pubDate = parseDate($('.title-yakov').eq(0).text(), 'YYYY-MM-DD');
                item.description = renderIndexDescription({
                    link: item.link!,
                    poster: item.poster!,
                });
                item.author = $('.title-yakov a span').text();
                delete item.poster;

                return item;
            })
        )
    );

    return {
        title: `${$('.login_register_header').text()} - 91porn`,
        link: siteUrl,
        item: items,
    };
}
