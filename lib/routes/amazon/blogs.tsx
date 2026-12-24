import { load } from 'cheerio';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import parser from '@/utils/rss-parser';
import { parseDate } from '@/utils/time';

const DEFAULT_CATEGORY = 'aws';

async function handler(ctx: Context): Promise<Data> {
    const category = ctx.req.param('category') ?? DEFAULT_CATEGORY;
    if (!/^[a-z0-9-]+$/.test(category)) {
        throw new InvalidParameterError('Invalid blog category');
    }

    const blogUrl = `https://aws.amazon.com/blogs/${category}/`;
    const rssXml = await ofetch(`${blogUrl}feed/`, { responseType: 'text' });
    const feed = await parser.parseString(rssXml);

    const items = await pMap(
        feed.items.slice(0, getRouteLimit(ctx, 20)),
        (item) =>
            cache.tryGet(item.link!, async () => {
                const $ = load(item['content:encoded'], null, false);
                const boxAuthors = $('.blog-author-box')
                    .toArray()
                    .map((el) => $(el).find('h2, h3, h4, h5').text().replaceAll(/\s+/g, ' '))
                    // Some boxes carry the name in bold text instead of a heading, the article page has it then
                    .filter(Boolean);

                const authorHeadings = $('h1, h2, h3, h4, h5, h6, p').filter((_, el) => /^(?:about(?:\s+(?:the|our))?\s+authors?|authors?\s+bio(?:\(s\)|s)?):?$/i.test($(el).text().trim()));
                authorHeadings.nextAll().remove();
                for (const el of [...authorHeadings, ...$('footer:has(.blog-author-box)')]) {
                    let $prev = $(el).prev();
                    while ($prev.is('hr') || ($prev.is('p') && !$prev.text().trim())) {
                        $prev.remove();
                        $prev = $(el).prev();
                    }
                    $(el).remove();
                }
                $('div.wp-caption[style]').removeAttr('style');
                const bodyImage = $('img').attr('src');

                const html = bodyImage && boxAuthors.length > 0 ? '' : await ofetch(item.link!, { publicOnly: true });
                const $page = load(html);
                const authors =
                    boxAuthors.length > 0
                        ? boxAuthors
                        : $page('[property="author"] [property="name"]')
                              .toArray()
                              .map((el) => $page(el).text());

                const enclosureLength = item.enclosure?.length as number | string | undefined;

                return {
                    title: item.title!,
                    link: item.link,
                    description: $.html().trim(),
                    pubDate: parseDate(item.isoDate!),
                    author: authors.map((name) => ({ name })),
                    category: item.categories,
                    guid: item.guid,
                    image: bodyImage ?? $page('meta[property="og:image"]').attr('content'),
                    enclosure_url: item.enclosure?.url,
                    enclosure_type: item.enclosure?.type,
                    enclosure_length: enclosureLength ? Number(enclosureLength) : undefined,
                };
            }),
        { concurrency: 5 }
    );

    return {
        title: feed.title!,
        description: feed.description || 'Official AWS Blog',
        link: blogUrl,
        language: feed.language,
        item: items,
    };
}

export const route: Route = {
    path: '/blogs/:category?',
    name: 'AWS Blog',
    url: 'aws.amazon.com/blogs',
    example: '/amazon/blogs/machine-learning',
    categories: ['blog'],
    view: ViewType.Articles,
    maintainers: ['ljh12138164'],
    parameters: {
        category: {
            description: 'Blog category slug from the URL path (e.g. `aws`, `machine-learning`, `compute`, `security`, `architecture`, `containers`, `devops`, `database`)',
            default: DEFAULT_CATEGORY,
        },
    },
    description:
        'Full-text articles from a specific AWS Blog category via `aws.amazon.com/blogs/<category>/feed/`, stripping the WordPress author bio footer, merging co-authors, and resolving article `og:image` covers when posts have no body images.',
    zh: {
        name: 'AWS 博客',
        parameters: {
            category: {
                description: 'AWS 博客分类路径标识（如 `aws`、`machine-learning`、`compute`、`security`、`architecture`、`containers`、`devops`、`database`）',
                default: DEFAULT_CATEGORY,
            },
        },
        description: '通过 `aws.amazon.com/blogs/<category>/feed/` 获取指定 AWS 博客分类全文，清理文末作者简介页脚、补全合著作者，并在正文无配图时抓取页面 `og:image` 作为封面，默认对应 `aws` 分类。',
    },
    radar: [
        {
            source: ['aws.amazon.com/blogs', 'aws.amazon.com/blogs/:category', 'aws.amazon.com/blogs/:category/feed', 'aws.amazon.com/blogs/:category/:slug'],
            target: '/blogs/:category?',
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
