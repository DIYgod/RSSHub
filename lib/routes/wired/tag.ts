import { load } from 'cheerio';
import pMap from 'p-map';

import type { Language, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import type { Item } from './types';

export const route: Route = {
    path: '/tag/:tag',
    example: '/wired/tag/facebook',
    parameters: { tag: 'Tag name' },
    radar: [
        {
            source: ['www.wired.com/tag/:tag/'],
        },
    ],
    name: 'Tags',
    maintainers: ['Naiqus'],
    handler,
};

async function handler(ctx) {
    const baseUrl = 'https://www.wired.com';
    const tag = ctx.req.param('tag');
    const link = `${baseUrl}/tag/${tag}/`;

    const response = await ofetch(link);
    const $ = load(response);
    const preloadedState: {
        transformed: {
            tag: {
                items: Item[];
            };
            'head.title': string;
            'head.description': string;
            logo: {
                sources: {
                    sm: {
                        url: string;
                    };
                };
            };
        };
    } = JSON.parse(
        $('script:contains("window.__PRELOADED_STATE__")')
            .text()
            .match(/window\.__PRELOADED_STATE__ = (.*);/)?.[1] ?? '{}'
    );

    const list = preloadedState.transformed.tag.items.map((item) => ({
        title: load(item.dangerousHed).text(),
        description: item.dangerousDek,
        link: `${baseUrl}${item.url}`,
        author: item.contributors.author.items.map((author) => author.name).join(', '),
        category: [item.rubric.name],
    }));
    const items = await pMap(
        list,
        async (item) => {
            const detail = await cache.tryGet(`wired:detail:v4:${item.link}`, async () => {
                const response = await ofetch(item.link);
                const $ = load(response);
                const preloadedState = JSON.parse(
                    $('script:contains("window.__PRELOADED_STATE__")')
                        .text()
                        .match(/window\.__PRELOADED_STATE__ = (.*);/)?.[1] ?? '{}'
                );

                const headerLeadAsset = $('div[data-testid*="ContentHeaderLeadAsset"]');
                headerLeadAsset.find('button').remove();
                // false postive: 'some' does not exist on type 'Cheerio<Element>'
                // oxlint-disable-next-line unicorn/prefer-array-some
                if (headerLeadAsset.find('video')) {
                    headerLeadAsset.find('video').attr('src', $('link[rel="preload"][as="video"]').attr('href'));
                    headerLeadAsset.find('video').attr('controls', '');
                    headerLeadAsset.find('video').attr('preload', 'metadata');
                    headerLeadAsset.find('video').removeAttr('autoplay');
                }

                const content = $('.body__inner-container')
                    .toArray()
                    .map((el) => {
                        const $el = $(el);
                        $el.find('noscript').each((_, el) => {
                            const $e = $(el);
                            $e.replaceWith($e.html() || '');
                        });

                        return $el.html();
                    })
                    .join('');

                return {
                    description: ($('div[class^=ContentHeaderDek]').prop('outerHTML') || '') + (headerLeadAsset.prop('outerHTML') || '') + content,
                    tags: preloadedState.transformed[preloadedState.transformed.coreDataLayer.content.contentType].tagCloud.tags.map((t: { tag: string }) => t.tag),
                    pubDate: parseDate(preloadedState.transformed.coreDataLayer.content.publishDate),
                    updated: parseDate(preloadedState.transformed.coreDataLayer.content.modifiedDate),
                };
            });
            return { ...item, pubDate: detail.pubDate, updated: detail.updated, description: detail.description, category: [...new Set([...item.category, ...detail.tags])] };
        },
        { concurrency: 3 }
    );

    return {
        title: preloadedState.transformed['head.title'],
        description: preloadedState.transformed['head.description'],
        link,
        image: `${baseUrl}${preloadedState.transformed.logo.sources.sm.url}`,
        language: 'en' as const satisfies Language,
        item: items,
    };
}
