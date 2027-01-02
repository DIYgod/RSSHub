import { load } from 'cheerio';
import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate, parseDateRange } from '@/utils/time';

import { namespace } from '../namespace';

const baseUrl = 'https://zjumaa.zju.edu.cn';

const typeMap = {
    dqzl: '当前展览',
    lszl: '历史展览',
    szzt: '数字展厅',
} as const;

type ExhibitionType = keyof typeof typeMap;

export const route: Route = {
    path: '/zjumaa/exhibition/:type',
    categories: ['travel'],
    example: '/zju/zjumaa/exhibition/dqzl',
    parameters: {
        type: 'Exhibition type, supported values: dqzl（当前展览）、lszl（历史展览）、szzt（数字展厅）.',
    },
    radar: [
        {
            source: ['zjumaa.zju.edu.cn/:type/list.htm', 'zjumaa.zju.edu.cn/:type'],
            target: '/zjumaa/exhibition/:type',
        },
    ],
    name: '展览信息',
    maintainers: ['magazian'],
    handler: async (ctx: Context): Promise<Data> => {
        const type = ctx.req.param('type') as ExhibitionType;
        if (!Object.hasOwn(typeMap, type)) {
            throw new InvalidParameterError(`Invalid exhibition type: ${type}. Supported types: ${Object.keys(typeMap).join(', ')}`);
        }
        const titleTag = typeMap[type];

        const listUrl = `${baseUrl}/${type}/list.htm`;
        const museumName = `${namespace.zh?.name || namespace.name}艺术与考古博物馆`;
        const response = await ofetch(listUrl);
        const $ = load(response);

        const items: DataItem[] = $('#wp_news_w13 ul.content > li')
            .toArray()
            .map((el) => {
                const $item = $(el);
                const title = $item.find('.content-right .title h3').text();
                const link = new URL($item.find('.content-right > a').attr('href')!, baseUrl).href;
                const rawImg = $item.find('.content-left img').attr('src');
                const imgUrl = rawImg ? new URL(rawImg, baseUrl).href : undefined;

                const fullDuration = $item
                    .find('.info p.time')
                    .text()
                    .replace(/^时间[：:]\s*/, '');
                const location = $item
                    .find('.info p.address')
                    .text()
                    .replace(/^地点[：:]\s*/, '');

                const { startDate, endDate } = parseDateRange(fullDuration.replaceAll(/\s+/g, ''));

                const description = renderToString(
                    <div>
                        <img src={imgUrl} />
                        <br />
                        <p>
                            <b>地点：</b>
                            {location || '参考详情'}
                        </p>
                        <p>
                            <b>开展：</b>
                            {startDate || '未定/常设'}
                        </p>
                        <p>
                            <b>闭展：</b>
                            {endDate || '未定/常设'}
                        </p>
                        {fullDuration && (
                            <p>
                                <small>原始展期：{fullDuration}</small>
                            </p>
                        )}
                    </div>
                );

                return {
                    title,
                    link,
                    pubDate: startDate ? parseDate(startDate, 8) : undefined,
                    description,
                    _extra: {
                        museumName,
                        location,
                        startDate,
                        endDate,
                    },
                };
            });

        return {
            title: `${museumName} - ${titleTag}`,
            link: listUrl,
            language: 'zh-CN',
            item: items,
        };
    },
};
