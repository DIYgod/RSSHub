import type { Context } from 'hono';

import type { Route } from '@/types';
import MarkdownIt from '@/utils/markdown-it';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const md = MarkdownIt({ linkify: true, breaks: true });

export const route: Route = {
    path: '/market-news-summary',
    categories: ['finance'],
    example: '/amis-outlook/market-news-summary',
    radar: [
        {
            source: ['www.amis-outlook.org/home'],
        },
    ],
    name: 'Market News Summary',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.amis-outlook.org/home',
};

async function handler(ctx: Context) {
    const link = 'https://www.amis-outlook.org/home';

    const response = await ofetch('https://www.amis-outlook.org/content/api/market-news-summaries', {
        query: {
            'filters[market_news_summary_edition][date][$notNull]': true,
            'sort[0]': 'market_news_summary_edition.date:desc',
            'sort[1]': 'market_news_summary_topic.orderBy:asc',
            'populate[0]': 'market_news_summary_topic',
            'populate[1]': 'market_news_summary_edition',
            'pagination[pageSize]': ctx.req.query('limit') ?? 35,
        },
    });

    const items = response.data.map((item) => ({
        title: item.shortDescription,
        description: md.render(item.descriptionList),
        link,
        guid: `amis-outlook:market-news-summary:${item.documentId}`,
        pubDate: parseDate(item.market_news_summary_edition.date),
        category: [item.market_news_summary_topic.title],
    }));

    return {
        title: 'Market News Summary - AMIS',
        link,
        item: items,
    };
}
