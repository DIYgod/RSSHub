import { load } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { Context } from 'hono';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderChartNotice, renderMlResearchDescription } from './templates/ml-research';

interface Post {
    published?: string;
    authorsOrdered: string | null;
    tags: Array<{ name: string }>;
    events: Array<{ name: string }>;
    links?: Array<{ type: string; url: string }>;
    social?: { url?: string } | null;
}

const feeds = {
    all: {
        title: 'Apple Machine Learning Research',
        link: 'https://machinelearning.apple.com/research',
        description: 'Latest research highlights, engineering deep dives, and publications from Apple Machine Learning Research.',
        pages: ['https://machinelearning.apple.com/highlights', 'https://machinelearning.apple.com/research'],
    },
    highlights: {
        title: 'Apple Machine Learning Research - Highlights',
        link: 'https://machinelearning.apple.com/highlights',
        description: 'Featured highlights and in-depth engineering articles from Apple Machine Learning Research.',
        pages: ['https://machinelearning.apple.com/highlights'],
    },
    research: {
        title: 'Apple Machine Learning Research - Publications',
        link: 'https://machinelearning.apple.com/research',
        description: 'Research publications, paper abstracts, authors, and code links from Apple Machine Learning Research.',
        pages: ['https://machinelearning.apple.com/research'],
    },
};

const handler = async (ctx: Context): Promise<Data> => {
    const category = ctx.req.param('category') || 'all';
    if (!Object.hasOwn(feeds, category)) {
        throw new InvalidParameterError(`Invalid category: ${category}`);
    }
    const { pages, ...feed } = feeds[category as keyof typeof feeds];

    const pageHtmls = await Promise.all(pages.map((url) => ofetch(url)));
    const posts: Array<{ slug: string; published: string }> = pageHtmls.flatMap((html) => JSON.parse(load(html)('script#__NEXT_DATA__').text())?.props?.pageProps?.posts ?? []);
    const latest = posts.toSorted((a, b) => b.published.localeCompare(a.published)).slice(0, Math.min(getRouteLimit(ctx, 20), 100));

    const items = await pMap(
        latest,
        ({ slug, published }) => {
            const link = `https://machinelearning.apple.com/research/${slug}`;
            return cache.tryGet(link, async () => {
                const html = await ofetch(link);
                const $ = load(html);
                const post: Post | undefined = JSON.parse($('script#__NEXT_DATA__').text())?.props?.pageProps?.posts?.[0];

                const $heroImage = $('#hero img');
                const heroImage = $heroImage.attr('src');
                const heroVideo = $('#hero video source').attr('src');
                const pageLinks = $('[data-testid="links"] a[href]')
                    .toArray()
                    .map((el) => ({ label: $(el).text(), href: $(el).attr('href') }));
                const links = pageLinks.length > 0 || !post?.links ? pageLinks : post.links.map((item) => ({ label: item.type === 'code' ? 'View source code' : 'View publication', href: item.url }));

                const $body = $('.post-article, .postBody');
                $body.find('button, .dotnav, .paddlenav, .katex-html').remove();
                const chartFigures = new Set<AnyNode>();
                $body.find('[role="tabpanel"], .inner-bleed-grid').each((_, panel) => {
                    const $panel = $(panel);
                    if ($panel.text().trim() || $panel.find('img, video, audio, table, pre, code').length > 0) {
                        return;
                    }
                    const $figure = $panel.closest('figure');
                    const figure = $figure.get(0)!;
                    if (chartFigures.has(figure)) {
                        $panel.remove();
                        return;
                    }
                    chartFigures.add(figure);
                    const heading = $figure.find('.figure-canvas h3, .figure-canvas h4').first().text();
                    $panel.replaceWith(renderChartNotice(`${link}#${$figure.attr('id')}`, heading));
                });
                $body.find('[role="tablist"]').remove();
                $body.find('img[aria-hidden]').removeAttr('aria-hidden');
                $body.find('video').attr('controls', '').attr('preload', 'metadata');
                $body.find('audio').attr('controls', '');
                $body.find('[style]').removeAttr('style');

                const category = post ? [...post.tags, ...post.events].map((tag) => tag.name.trim()) : [];
                return {
                    title: $('h1').first().text(),
                    link,
                    pubDate: parseDate(post?.published || published),
                    author: (post?.authorsOrdered ? post.authorsOrdered.split(',').map((name) => name.trim()) : ['Apple Machine Learning Research']).map((name) => ({ name })),
                    category: category.length > 0 ? category : undefined,
                    description: renderMlResearchDescription(heroImage, $heroImage.attr('alt'), heroVideo, $body.html(), links),
                    image: post?.social?.url ?? heroImage ?? $body.find('img').attr('src'),
                };
            });
        },
        { concurrency: 5 }
    );

    return { ...feed, language: 'en', item: items };
};

export const route: Route = {
    path: '/ml-research/:category?',
    name: 'Machine Learning Research',
    url: 'machinelearning.apple.com',
    categories: ['programming'],
    view: ViewType.Articles,
    example: '/apple/ml-research',
    maintainers: ['ljh12138164'],
    parameters: {
        category: {
            description: 'Content category: `all` (default, highlights + research papers), `highlights` (featured research & engineering articles), or `research` (research publications).',
            default: 'all',
            options: [
                { value: 'all', label: 'All' },
                { value: 'highlights', label: 'Highlights' },
                { value: 'research', label: 'Research Publications' },
            ],
        },
    },
    description: 'Full-text engineering highlights and research publications (with full abstracts, KaTeX math, audio/video, and arXiv/GitHub links) from Apple Machine Learning Research (`machinelearning.apple.com`).',
    zh: {
        name: '机器学习研究',
        description: '获取 Apple Machine Learning Research（`machinelearning.apple.com`）的精选技术长文与研究论文（含完整摘要、公式、音视频及 arXiv/GitHub 源码链接）。',
        parameters: {
            category: '内容分类：默认 `all`（精选文章 + 研究论文合并按时间排序），可选 `highlights`（精选工程与研究博客）或 `research`（论文全库）。',
        },
    },
    radar: [
        {
            source: ['machinelearning.apple.com/', 'machinelearning.apple.com/research/:slug'],
            target: '/ml-research',
        },
        {
            source: ['machinelearning.apple.com/highlights'],
            target: '/ml-research/highlights',
        },
        {
            source: ['machinelearning.apple.com/research'],
            target: '/ml-research/research',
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
