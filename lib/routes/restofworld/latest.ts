import { load } from 'cheerio';
import pMap from 'p-map';

import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderArticleDescription } from './templates/description';

interface JsonLdPerson {
    name?: string;
}

interface JsonLdArticle {
    '@type'?: string | string[];
    dateModified?: string;
    author: JsonLdPerson[];
    articleSection?: string | string[];
    keywords?: string | string[];
}

interface JsonLdGraph {
    '@graph'?: JsonLdArticle[];
}

async function handler(ctx): Promise<Data> {
    const feedXml = await ofetch('https://restofworld.org/feed/latest/');
    const $feed = load(feedXml, { xmlMode: true });

    const items = await pMap(
        $feed('item').toArray().slice(0, getRouteLimit(ctx, 12)),
        (el) => {
            const $item = $feed(el);
            const link = $item.find('guid').text();
            return cache.tryGet(link, async () => {
                const html = await ofetch(link);
                const $ = load(html);
                const graph: JsonLdGraph = JSON.parse($('script[type="application/ld+json"]:contains("NewsArticle")').text());
                const jsonLd = graph['@graph']?.find((node) => node['@type'] === 'NewsArticle');

                const content = $('.post-content');
                content.find('.series-footer, .datawrapper__explore, .native-share-btn').remove();
                content.find('.explainer-tag').each((_, tag) => {
                    $(tag).find('.description, .info-icon').remove();
                    const termLink = $(tag).find('mark.term a');
                    $(tag).replaceWith($('<a>').attr('href', termLink.attr('href')).text(termLink.text()));
                });
                content.find('iframe').each((_, frame) => {
                    const src = frame.attribs.src || frame.attribs['data-src'];
                    $(frame).attr('src', src).removeAttr('data-src');
                });
                content.find('.embed--datawrapper').each((_, wrap) => {
                    const iframe = $(wrap).find('iframe');
                    const chartTitle = iframe.attr('title') ?? '';
                    const chartLink = $('<a>').attr('href', iframe.attr('src')).text(chartTitle);
                    $(wrap).append($('<figcaption>').append(chartLink));
                });
                content.find('img').removeAttr('srcset sizes style');

                const heroImage = $('.post-header__image img');
                return {
                    title: $item.find('title').text(),
                    link,
                    description: renderArticleDescription({
                        heroImageUrl: heroImage.attr('src'),
                        heroAlt: heroImage.attr('alt'),
                        heroCaption: $('.post-header__image figcaption').text().trim(),
                        dek: $('.post-header__text__dek').text().trim(),
                        bodyHtml: content.html() ?? '',
                    }),
                    pubDate: parseDate($item.find('pubDate').text()),
                    updated: jsonLd?.dateModified ? parseDate(jsonLd.dateModified) : undefined,
                    author: jsonLd?.author.map((person) => person.name).join(', '),
                    category: [...new Set([$('.post-header__text__section').text(), ...[jsonLd?.articleSection ?? [], jsonLd?.keywords ?? []].flat().flatMap((value) => value.split(','))])],
                    image: heroImage.attr('src'),
                };
            });
        },
        { concurrency: 2 }
    );

    return {
        title: 'Rest of World - Latest',
        description: 'Latest full-text stories from Rest of World covering global technology outside the West.',
        link: 'https://restofworld.org/latest/',
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/latest',
    name: 'Latest',
    url: 'restofworld.org/latest',
    example: '/restofworld/latest',
    categories: ['new-media'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description: 'Latest full-text articles from Rest of World (`restofworld.org/latest/`), enriching the excerpt-only official RSS feed with complete story bodies, Datawrapper chart embeds, and image credits.',
    zh: {
        name: '最新资讯',
        description: '获取 Rest of World 最新全文报道（`restofworld.org/latest/`），在官方仅含摘要的 RSS 基础上补全完整文章正文、Datawrapper 图表与图片来源署名。',
    },
    radar: [
        {
            source: ['restofworld.org', 'restofworld.org/latest', 'restofworld.org/latest/*'],
            target: '/latest',
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    handler,
};
