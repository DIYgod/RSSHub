import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDateStrict } from '@/utils/time';

async function handler(ctx: Context): Promise<Data> {
    const lang = ctx.req.param('lang');
    const normalizedLang = lang?.toLowerCase() ?? 'en';
    const isZh = ['zh-hans', 'zh-cn', 'zh'].includes(normalizedLang);
    if (!isZh && !['en', 'en-us'].includes(normalizedLang)) {
        throw new InvalidParameterError(`Unsupported language parameter "${lang}". Expected "en" or "zh-Hans".`);
    }
    const listUrl = `https://developers.openai.com${isZh ? '/zh-Hans' : ''}/blog`;
    const html = await ofetch<string>(listUrl);
    const $ = load(html);
    const cards = $('main a.resource-item[href]').toArray().slice(0, getRouteLimit(ctx, 20));

    const items = await pMap(
        cards,
        (card) => {
            const $card = $(card);
            const link = new URL($card.attr('href')!, listUrl).href;
            return cache.tryGet(`openai:developers:blog:v2:${link}`, async () => {
                const articleHtml = await ofetch<string>(link);
                const $article = load(articleHtml);
                const $header = $article('main header');
                const ogImage = $article('meta[property="og:image"]').attr('content')!;

                const $body = $article('article#mainContent');
                $body.find('script, style, button, [role="tablist"], .exclude-from-copy, .syntax-highlighter-line-numbers, svg[aria-hidden="true"]').remove();
                $body.find('[hidden]').removeAttr('hidden');
                $body.find('.code-block.hidden').removeClass('hidden');
                $body.find('[data-panel], [role="tabpanel"], [role="region"]').removeAttr('inert').removeAttr('aria-hidden');
                // Unwrap <astro-island> wrappers (serialized duplicate code payloads) and per-token Shiki <span> elements inside <pre>.
                for (const wrapper of $body.find('astro-island, pre span').toArray().toReversed()) {
                    const $wrapper = $article(wrapper);
                    $wrapper.replaceWith($wrapper.contents());
                }
                $body.find('pre').each((_, pre) => {
                    const $pre = $article(pre);
                    const $code = $pre.find('code');
                    const codeLang = $code.attr('data-language') || $pre.attr('data-language');
                    $pre.add($code).removeAttr('style class data-1p-ignore data-copy-ignore data-syntax-highlighter-id data-language data-wrap-long-lines');
                    $code.addClass(`language-${codeLang}`);
                });
                $body
                    .find('[style]')
                    .filter((_, styled) => $article(styled).closest('svg, pre, code').length === 0)
                    .removeAttr('style');
                $body.find('div').each((_, div) => {
                    const $div = $article(div);
                    if (!$div.text().trim() && $div.find('img, video, audio, source, track, table, iframe, svg, math, pre, code, hr').length === 0) {
                        $div.remove();
                    }
                });

                const dataItem: DataItem = {
                    title: $card.find('.line-clamp-2').text(),
                    link,
                    description: $body.html()?.trim(),
                    pubDate: parseDateStrict($header.find('span.text-default.font-medium').first().text(), ['MMM D, YYYY', 'MMMM D, YYYY']),
                    author: $header
                        .find('p')
                        .has('span.font-medium.text-default')
                        .text()
                        .trim()
                        .replace(/^(?:Authors?|作者)\s*[:：]\s*/i, '')
                        .replaceAll(/\s+/g, ' '),
                    category: [$header.find('span.text-secondary').text()],
                    image: new URL(ogImage).pathname.startsWith('/og/') ? new URL($header.next('div').find('img').attr('src')!, link).href : ogImage,
                };
                return dataItem;
            });
        },
        { concurrency: 5 }
    );

    return {
        title: $('main header h1').text().trim(),
        description: $('meta[name="description"]').attr('content'),
        link: listUrl,
        language: isZh ? 'zh-CN' : 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/developers/blog/:lang?',
    name: 'Developers Blog',
    url: 'developers.openai.com/blog',
    example: '/openai/developers/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    parameters: {
        lang: {
            description: 'Language code (`en` by default, `zh-Hans` for Simplified Chinese).',
            default: 'en',
            options: [
                { value: 'en', label: 'English' },
                { value: 'zh-Hans', label: '简体中文' },
            ],
        },
    },
    description:
        'Full-text engineering and developer posts from the official OpenAI Developer Blog (`developers.openai.com/blog` by default, or `zh-Hans` for Simplified Chinese). Fetches up to 20 entries by default; supports the common `limit` parameter.',
    zh: {
        name: '开发者博客',
        parameters: {
            lang: {
                description: '语言版本（默认 `en` 对应英文站，传入 `zh-Hans` 可切换简体中文站）。',
                default: 'en',
                options: [
                    { value: 'en', label: 'English' },
                    { value: 'zh-Hans', label: '简体中文' },
                ],
            },
        },
        description: '抓取 OpenAI 官方开发者博客全文（涵盖 Codex、Agents SDK、API 工程实践等，默认英文站，传入 `zh-Hans` 切换中文站），默认返回最多 20 篇，支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['developers.openai.com/blog', 'developers.openai.com/blog/:slug'],
            target: '/developers/blog',
        },
        {
            source: ['developers.openai.com/zh-Hans/blog', 'developers.openai.com/zh-Hans/blog/:slug'],
            target: '/developers/blog/zh-Hans',
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
        supportRadar: true,
    },
    handler,
};
