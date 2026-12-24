import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import type { Data, DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const svgClassAttrs = new Map<string, Record<string, string>>(
    Object.entries<Record<string, string>>({
        ground: { fill: 'var(--figure-background)' },
        primary: { fill: 'var(--figure-text)' },
        secondary: { fill: 'var(--figure-muted)' },
        subtle: { fill: 'var(--figure-subtle)' },
        label: { fill: '#e3e5e1', 'font-size': '16px' },
        title: { fill: '#e3e5e1', 'font-size': '15px' },
        pill: { fill: '#8d918a', 'font-size': '11px' },
        sub: { fill: '#8d918a', 'font-size': '13px' },
        term: { fill: '#d4d7d1', 'font-size': '10.5px' },
        grid: { stroke: 'var(--figure-grid)', 'stroke-opacity': '0.25', 'stroke-width': '1' },
        axis: { stroke: 'var(--figure-grid)', 'stroke-opacity': '0.25', 'stroke-width': '1' },
        reference: { stroke: 'var(--figure-muted)', 'stroke-opacity': '0.6', 'stroke-width': '1', 'stroke-dasharray': '5 6' },
        'text-v2-primary-neutral-500': { color: '#a8aba6' },
        'fill-v2-primary-neutral-400': { fill: '#c4c7c1' },
        'stroke-v2-primary-neutral-500': { stroke: '#a8aba6' },
        'stroke-v2-primary-pure-black': { stroke: '#000' },
        'fill-v2-primary-neutral-0': { fill: '#fff' },
    })
);

const defaultVars = {
    '--figure-background': '#10120f',
    '--figure-surface': '#151714',
    '--figure-text': '#eef2eb',
    '--figure-muted': '#a8aba6',
    '--figure-subtle': '#80867c',
    '--figure-border': '#4b4d4a',
    '--figure-structure': '#fcfffa',
    '--figure-grid': '#a8aba6',
    '--figure-accent': '#7fee64',
};

const parseCssVars = (css: string): Record<string, string> => Object.fromEntries(css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}\n]+)/gi).map(([, name, value]) => [name, value.trim()]));

const resolveCssVars = (value: string, vars: Record<string, string>): string => value.replaceAll(/var\(\s*(--[a-z0-9-]+)\s*\)/gi, (token, name: string) => (Object.hasOwn(vars, name) ? resolveCssVars(vars[name], vars) : token));

async function handler(ctx: Context): Promise<Data> {
    const atomXml = await ofetch('https://modal.com/blog/atom.xml', { responseType: 'text' });
    const $feed = load(atomXml, { xmlMode: true });
    const entries = $feed('feed > entry').toArray().slice(0, getRouteLimit(ctx, 20));

    const items = await pMap(
        entries,
        (entry) => {
            const $entry = $feed(entry);
            const link = $entry.children('link').attr('href')!;
            return cache.tryGet(`modal:blog:${link}`, async () => {
                const html = await ofetch<string>(link);
                const $ = load(html);
                const $body = $('.article-body');
                const sheetVars =
                    $body.find('svg').find('[fill*="var("], [stroke*="var("]').length > 0
                        ? await Promise.all(
                              $('link[rel="stylesheet"]')
                                  .toArray()
                                  .map((sheet) => {
                                      const href = new URL($(sheet).attr('href')!, link).href;
                                      return cache.tryGet(`modal:css:${href}`, async () => {
                                          const css = await ofetch<string>(href);
                                          return parseCssVars(css);
                                      });
                                  })
                          )
                        : [];
                const vars: Record<string, string> = Object.assign({}, defaultVars, ...sheetVars, parseCssVars($('style').text()));
                $body.find('button, [role="tablist"], svg[aria-hidden="true"]').remove();
                for (const svg of $body.find('svg').toArray()) {
                    const $svg = $(svg);
                    const activeState = $svg.find('[data-compare-button][aria-pressed="true"]').attr('data-compare-button');
                    for (const el of $svg.find('[data-compare-state]').toArray()) {
                        const $state = $(el);
                        if ($state.attr('data-compare-state') === activeState) {
                            $state.removeAttr('display').removeAttr('aria-hidden');
                        } else {
                            $state.remove();
                        }
                    }
                    const $pressed = $svg.find('[data-compare-button][aria-pressed="true"]');
                    $pressed.find('rect').attr('fill', vars['--figure-accent']).attr('stroke', 'none');
                    $pressed.find('text').attr('fill', vars['--figure-background']);
                    $svg.find('[data-compare-button]').removeAttr('style');
                    $svg.find('[data-compare-playback], [data-playback-icon]').remove();

                    if ($svg.hasClass('diagram') || $svg.attr('data-import')) {
                        $svg.attr({ 'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace', width: '100%' }).removeAttr('height');
                    }
                    for (const node of $svg.find('*').addBack().toArray()) {
                        const $node = $(node);
                        for (const attr of ['fill', 'stroke']) {
                            const value = $node.attr(attr);
                            if (value?.includes('var(')) {
                                $node.attr(attr, resolveCssVars(value, vars));
                            }
                        }
                        const classes = ($node.attr('class') ?? '').split(/\s+/);
                        for (const cls of classes) {
                            const attrs = Object.entries(svgClassAttrs.get(cls) ?? {});
                            for (const [attr, value] of attrs) {
                                if ($node.attr(attr) === undefined) {
                                    $node.attr(attr, resolveCssVars(value, vars));
                                }
                            }
                        }
                    }
                }
                $body
                    .find('[style]')
                    .filter((_, styled) => $(styled).closest('svg').length === 0)
                    .removeAttr('style');
                $body
                    .find('*')
                    .addBack()
                    .contents()
                    .filter((_, node) => node.type === 'comment')
                    .remove();
                $body.find('video').removeAttr('aria-hidden').removeAttr('tabindex').attr('controls', '');
                $body.find('div').each((_, div) => {
                    const $div = $(div);
                    if (!$div.text().trim() && $div.find('img, video, audio, table, iframe, svg, math, pre, code, hr').length === 0) {
                        $div.remove();
                    }
                });

                const ld: { author: Array<{ name: string }> | { name: string }; image: string } = JSON.parse($('script[type="application/ld+json"]:contains("BlogPosting")').text());
                const category = $('article').children('header').children('div').eq(0).children('span').text();
                const image = $body.find('img').attr('src') ?? ld.image;
                const dataItem: DataItem = {
                    title: $entry.children('title').text(),
                    link,
                    description: $body.html()!,
                    pubDate: parseDate($entry.children('updated').text()),
                    author: [ld.author]
                        .flat()
                        .map(({ name }) => name)
                        .join(', '),
                    category: category ? [category] : undefined,
                    image: new URL(image, link).href,
                };
                return dataItem;
            });
        },
        { concurrency: 5 }
    );

    return {
        title: $feed('feed > title').text(),
        description: 'Engineering deep dives, product updates, and stories from Modal.',
        link: 'https://modal.com/blog',
        language: 'en',
        item: items,
    };
}

export const route: Route = {
    path: '/blog',
    name: 'Blog',
    url: 'modal.com/blog',
    example: '/modal/blog',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    description:
        'Full-text articles, engineering deep dives, product updates, and customer stories from the official Modal blog. Fetches up to 20 entries by default via the official Atom feed; supports the common `limit` parameter.',
    zh: {
        name: '博客',
        description: '通过官方 Atom Feed 发现并抓取 Modal 官方博客全文（涵盖工程实践、产品发布、研究文章与客户案例），默认获取最多 20 篇，支持通用 `limit` 参数。',
    },
    radar: [
        {
            source: ['modal.com/blog', 'modal.com/blog/:slug', 'modal.com/blog/atom.xml'],
            target: '/blog',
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
