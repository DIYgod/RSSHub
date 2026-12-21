import { load } from 'cheerio';
import type { Context } from 'hono';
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
                const publishedTime =
                    new URL(link).hostname === 'www.bjqtm.com'
                        ? await cache.tryGet(link, async () => {
                              const detailHtml = await ofetch(link);
                              return load(detailHtml)('meta[property="article:published_time"]').attr('content') ?? '';
                          })
                        : '';

                const pubDate = publishedTime ? parseDate(publishedTime) : undefined;

                const description = renderToString(
                    <div>
                        <img src={imgUrl} />
                        <br />
                        <p>
                            <b>地点：</b>
                            {'参考详情'}
                        </p>
                        <p>
                            <b>开展：</b>
                            {'未定/常设'}
                        </p>
                        <p>
                            <b>闭展：</b>
                            {'未定/常设'}
                        </p>
                    </div>
                );

                return {
                    title,
                    link,
                    pubDate,
                    description,
                    _extra: {
                        museumName,
                    },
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
