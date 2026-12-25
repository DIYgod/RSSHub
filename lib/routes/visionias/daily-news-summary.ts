import { load } from 'cheerio';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDateStrict } from '@/utils/time';

import { baseUrl } from './utils';

export const route: Route = {
    path: '/dailySummary',
    example: '/visionias/dailySummary',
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
            source: ['visionias.in/current-affairs/upsc-daily-news-summary'],
            target: '/dailySummary',
        },
    ],
    name: 'Daily News Summary',
    maintainers: ['Rjnishant530'],
    handler,
};

async function handler(): Promise<Data> {
    const response = await ofetch(`${baseUrl}/current-affairs/upsc-daily-news-summary`);

    const items = processNews(response);

    return {
        title: 'Daily News Summary | Vision IAS',
        link: `${baseUrl}/current-affairs/upsc-daily-news-summary`,
        description:
            'Get concise and efficient summaries of key articles from prominent newspapers. Our daily news digest ensures quick reading and easy understanding, helping you stay informed about important events and developments without spending hours going through full articles. Perfect for focused and timely updates.',
        language: 'en',
        item: items,
        image: `${baseUrl}/current-affairs/images/news-today-logo.svg`,
        icon: 'https://cdn.visionias.in/new-system-assets/images/home_page/home/vision-logo-footer.png',
        logo: 'https://cdn.visionias.in/new-system-assets/images/home_page/home/vision-logo-footer.png',
    };
}

function processNews(page: string) {
    const $ = load(page);
    const items = $('#quiz-start div[x-data="{ isExpanded: false }"]')
        .toArray()
        .map((item): DataItem => {
            const title = $(item).find('a>h5').text();
            const content = $(item).find('a>div');
            const metadata = content.children('ul').first().children('li');
            const category = [
                metadata.eq(1).text(),
                ...content
                    .children('ul')
                    .eq(1)
                    .children('li')
                    .toArray()
                    .map((tag) => $(tag).text()),
            ];
            const link = $(item).find('div>p>a').attr('href') || '';
            return {
                title,
                link,
                // The link is the newspaper's home page, shared by every summary from that paper.
                guid: `${link}#${title}`,
                description: content.children('div[x-show]').html(),
                pubDate: parseDateStrict(metadata.eq(2).text(), 'YYYY-MM-DD'),
                category,
            };
        });

    return items;
}
