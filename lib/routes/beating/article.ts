import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

const rootUrl = 'https://www.beating.news';
const apiBase = `${rootUrl}/app-api`;
const pageSize = 20;
const maxPages = 10;

type BeatingAuthor = {
    id: number;
    name: string;
    avatar?: string;
};

type BeatingTag = {
    id: number;
    name: string;
};

type BeatingArticle = {
    id: number;
    title: string;
    share_url?: string;
    h5?: string;
    img_url?: string;
    abstract?: string;
    time: number;
    tag?: BeatingTag[];
    author?: BeatingAuthor[];
};

type BeatingArticleDetail = {
    summary?: string;
    body_html?: string;
    header_image?: string;
    tag?: BeatingTag[];
    author?: BeatingAuthor[];
};

type ListResponse = {
    code: number;
    msg: string;
    data: {
        page: number;
        total: number;
        totalPage: number;
        data: BeatingArticle[];
    };
};

type DetailResponse = {
    code: number;
    msg: string;
    data: BeatingArticleDetail;
};

const fetchApi = <T>(path: string, query?: Record<string, number | string>) =>
    ofetch<T>(`${apiBase}${path}`, {
        query,
        headers: {
            language: 'cn',
        },
    });

const cleanDescription = (html: string | undefined, link: string) => {
    if (!html) {
        return html;
    }

    const $ = load(html, null, false);

    $('blockquote').each((_, element) => {
        const blockquote = $(element);
        const text = blockquote.text().trim();

        if (text.startsWith('原文标题') || text.startsWith('原文作者')) {
            blockquote.remove();
            return;
        }

        const anchor = blockquote.find('a');
        if (text !== '原文链接' || anchor.length === 0) {
            return;
        }

        anchor.attr('href', link).attr('target', '_blank').attr('rel', 'noreferrer noopener');
        blockquote.replaceWith($('<p></p>').append(anchor));
    });

    return $.html();
};

export const route: Route = {
    path: '/article',
    categories: ['new-media'],
    view: ViewType.Articles,
    example: '/beating/article',
    name: '深度文章',
    maintainers: ['grill-glitch'],
    handler,
    radar: [
        {
            title: '深度文章',
            source: ['www.beating.news/article'],
            target: '/article',
        },
    ],
};

async function handler(ctx) {
    const limit = Math.min(getRouteLimit(ctx, 100), maxPages * pageSize);
    const pageCount = Math.ceil(limit / pageSize);
    const pages = await Promise.all(
        Array.from({ length: pageCount }, async (_, index) => {
            const response = await fetchApi<ListResponse>('/content/articles', {
                page: index + 1,
                size: pageSize,
            });
            return response.data.data;
        })
    );

    const articles: BeatingArticle[] = [];
    for (const pageArticles of pages) {
        articles.push(...pageArticles);
        if (pageArticles.length < pageSize) {
            break;
        }
    }

    const selectedArticles = articles.slice(0, limit);

    const items = await pMap(
        selectedArticles,
        async (article): Promise<DataItem> => {
            const detail = await cache.tryGet(`beating:article:${article.id}`, async (): Promise<BeatingArticleDetail> => {
                const detailResponse = await fetchApi<DetailResponse>('/content/info', {
                    id: article.id,
                });
                return detailResponse.data;
            });

            const authors = detail?.author ?? article.author;
            const tags = detail?.tag ?? article.tag;
            const link = article.share_url || article.h5 || `${rootUrl}/news/${article.id}`;

            return {
                title: article.title,
                link,
                description: cleanDescription(detail?.body_html || detail?.summary || article.abstract, link),
                pubDate: parseDate(article.time, 'X'),
                author: authors?.map((author) => ({
                    name: author.name,
                    avatar: author.avatar,
                })),
                category: tags?.map((tag) => tag.name),
                image: detail?.header_image || article.img_url,
            };
        },
        { concurrency: 5 }
    );

    return {
        title: '动察 Beating - 深度文章',
        link: `${rootUrl}/article`,
        item: items,
    };
}
