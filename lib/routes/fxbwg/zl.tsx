import { load } from 'cheerio';
import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate, parseDateRange } from '@/utils/time';

import { namespace } from './namespace';

const baseUrl = 'https://www.fxbwg.cn';

const typeMap: Record<string, { path: string; name: string }> = {
    jptz: { path: '/zl-jptz/', name: '当前展览' },
    zlhg: { path: '/zl-zlhg/', name: '展览回顾' },
};

export const route: Route = {
    path: '/zl/:type',
    categories: ['travel'],
    example: '/fxbwg/zl/jptz',
    parameters: {
        type: 'Exhibition type: `jptz` (当前展览) or `zlhg` (展览回顾)',
    },
    radar: [
        {
            source: ['www.fxbwg.cn/zl-jptz/'],
            target: '/zl/jptz',
        },
        {
            source: ['www.fxbwg.cn/zl-zlhg/'],
            target: '/zl/zlhg',
        },
    ],
    name: '陈列展览',
    maintainers: ['magazian'],
    handler: async (ctx: Context): Promise<Data> => {
        const type = ctx.req.param('type');
        const typeConfig = type ? typeMap[type] : undefined;
        if (!typeConfig) {
            throw new InvalidParameterError(`Invalid exhibition type: ${type}. Supported values: ${Object.keys(typeMap).join(', ')}`);
        }

        const museumName = namespace.zh?.name || namespace.name;
        const pageUrl = `${baseUrl}${typeConfig.path}`;
        const response = await ofetch(pageUrl);
        const $ = load(response);

        const items: DataItem[] = $('#main .Special_exhibition_list')
            .toArray()
            .map((el): DataItem => {
                const $item = $(el);
                const rawHref = $item.find('a').attr('href');

                const link = new URL(rawHref!, pageUrl).href;

                const title = $item.find('.Special_exhibition_list_cont h4').text();

                const rawImg = $item.find('.Special_exhibition_list_pic img').attr('src');
                const imgUrl = new URL(rawImg!, pageUrl).href;

                const fullDuration = $item.find('.Special_exhibition_list_cont i.icon-igw-f-calendar').next('span').text() || undefined;
                const location = $item.find('.Special_exhibition_list_cont i.icon-dizhi_address').next('span').text() || undefined;

                const { startDate, endDate } = parseDateRange(fullDuration);
                const pubDate = startDate ? parseDate(startDate, 'YYYY-MM-DD', 8) : undefined;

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
                    pubDate,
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
            title: `${museumName} - ${typeConfig.name}`,
            link: pageUrl,
            language: 'zh-CN',
            item: items,
        };
    },
};
