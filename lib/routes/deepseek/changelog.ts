import { load } from 'cheerio';
import type { Context } from 'hono';

import type { Data, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const handler = async (ctx: Context): Promise<Data> => {
    const language = ctx.req.param('language');
    const updatesUrl = `https://api-docs.deepseek.com${language === 'en' ? '' : '/zh-cn'}/updates/`;
    const response = await ofetch(updatesUrl);
    const $ = load(response);

    const items = $('.theme-doc-markdown > div > div > h2')
        .toArray()
        .map((heading) => {
            const $heading = $(heading);
            const date = /\d{4}-\d{2}-\d{2}/.exec($heading.text())?.[0];
            const $content = $heading.nextUntil('hr, h2');
            $content.find('.hash-link').remove();
            const $title = $content.filter('h3').first();

            return {
                title: $title.text(),
                link: `${updatesUrl}#${$title.attr('id')}`,
                pubDate: date ? parseDate(`${date}T00:00:00Z`) : undefined,
                description: $content
                    .not($title)
                    .toArray()
                    .map((element) => $.html(element))
                    .join(''),
            };
        });

    return {
        title: language === 'en' ? 'DeepSeek Change Log' : 'DeepSeek 更新日志',
        link: updatesUrl,
        item: items,
        language: language === 'en' ? 'en' : 'zh-CN',
    };
};

export const route: Route = {
    path: '/changelog/:language?',
    categories: ['program-update'],
    example: '/deepseek/changelog',
    parameters: {
        language: 'Language, use `en` for English; defaults to Chinese',
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['api-docs.deepseek.com/updates'],
            target: '/changelog/en',
        },
        {
            source: ['api-docs.deepseek.com/zh-cn/updates'],
            target: '/changelog',
        },
    ],
    name: 'Change Log',
    maintainers: ['ljh12138164'],
    handler,
    url: 'api-docs.deepseek.com',
    description: 'DeepSeek API change log in Chinese and English.',
    zh: {
        name: '更新日志',
        parameters: {
            language: '语言，可选 `en`，默认为中文',
        },
        description: 'DeepSeek API 更新日志，支持中文和英文。',
    },
};
