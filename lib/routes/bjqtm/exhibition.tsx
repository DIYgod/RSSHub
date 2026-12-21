import { load } from 'cheerio';
import type { Context } from 'hono';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { namespace } from './namespace';

const baseUrl = 'https://www.bjqtm.com';

const typeMap = {
    jbcl: '基本陈列',
    ztzl: '专题展览',
    lszl: '临时展览',
    jlwz: '交流外展',
    szzt: '数字展厅',
    wszt: '网上展厅',
} as const;

type ExhibitionType = keyof typeof typeMap;

export const route: Route = {
    path: '/exhibition/:type',
    categories: ['travel'],
    example: '/bjqtm/exhibition/lszl',
    parameters: {
        type: 'Exhibition type, supported values: jbcl（基本陈列）、ztzl（专题展览）、lszl（临时展览）、jlwz（交流外展）、szzt（数字展厅）、wszt（网上展厅）.',
    },
    radar: [
        {
            source: ['www.bjqtm.com/category/clzl/:type'],
            target: '/exhibition/:type',
        },
    ],
    name: '陈列展览',
    maintainers: ['magazian'],
    handler: async (ctx: Context): Promise<Data> => {
        const type = ctx.req.param('type') as ExhibitionType;
        if (!Object.hasOwn(typeMap, type)) {
            throw new InvalidParameterError(`Invalid exhibition type: ${type}. Supported types: ${Object.keys(typeMap).join(', ')}`);
        }
        const titleTag = typeMap[type];

        const listUrl = `${baseUrl}/category/clzl/${type}`;
        const museumName = namespace.zh?.name || namespace.name;
        const response = await ofetch(listUrl);
        const $ = load(response);

        const rawItems = $('.wp-block-lazyblock-articles > a')
            .toArray()
            .map((el) => {
                const $item = $(el);
                const title = $item.find('.title').text();
                const link = new URL($item.attr('href')!, listUrl).href;
                const imgUrl = $item.find('img.img').attr('src');

                return { title, link, imgUrl };
            });

        const items: DataItem[] = await pMap(
            rawItems,
            async ({ title, link, imgUrl }): Promise<DataItem> => {
                const renderDescription = (content?: string) =>
                    renderToString(
                        <div>
                            {imgUrl && !content?.includes(imgUrl) ? <img src={imgUrl} /> : null}
                            {content ? raw(content) : null}
                        </div>
                    );

                let detail: { pubDate?: string; description: string } = { description: renderDescription() };
                if (new URL(link).hostname === 'www.bjqtm.com') {
                    try {
                        detail = await cache.tryGet(link, async () => {
                            const detailHtml = await ofetch(link);
                            const $detail = load(detailHtml);
                            const $content = $detail('.wp-block-post-content');
                            $content.find('noscript, script, style').remove();
                            $content.find('[data-src]').each((_, el) => {
                                const $el = $detail(el);
                                $el.attr('src', $el.attr('data-src'));
                                $el.removeAttr('data-src');
                            });

                            return {
                                pubDate: $detail('meta[property="article:published_time"]').attr('content'),
                                description: renderDescription($content.html() ?? undefined),
                            };
                        });
                    } catch {
                        // Some detail pages redirect to a 404, keep the item without pubDate
                    }
                }

                return {
                    title,
                    link,
                    pubDate: detail.pubDate ? parseDate(detail.pubDate) : undefined,
                    description: detail.description,
                };
            },
            { concurrency: 5 }
        );

        return {
            title: `${museumName} - ${titleTag}`,
            link: listUrl,
            language: 'zh-CN',
            item: items,
        };
    },
};
