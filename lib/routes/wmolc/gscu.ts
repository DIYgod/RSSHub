import { load } from 'cheerio';
import { html } from 'hono/html';

import type { Data, Route } from '@/types';
import { parseDate } from '@/utils/time';

import { fetchBoard } from './tls';

export const route: Route = {
    path: '/gscu',
    name: 'Global Seasonal Climate Update',
    categories: ['forecast'],
    example: '/wmolc/gscu',
    maintainers: ['zishuQ'],
    radar: [
        {
            source: ['www.wmolc.org/gscuBoard/list'],
            target: '/gscu',
        },
    ],
    handler,
};

async function handler(): Promise<Data> {
    const link = 'https://www.wmolc.org/gscuBoard/list';
    const response = await fetchBoard(link);
    const $ = load(response, { baseURI: link });
    const item = $('.board tbody tr')
        .toArray()
        .flatMap((row) => {
            const subject = $(row).find('td.subject');
            const report = $(row).find('a:has(.sprite-ic_file)').prop('href');
            if (!report || !subject.length) {
                return [];
            }
            const supplement = $(row).find('a:has(.sprite-ic_file2)').prop('href');
            return {
                title: subject.text(),
                link: report,
                pubDate: parseDate(subject.next().text(), 'YYYY-MM-DD', 'Asia/Seoul'),
                enclosure_url: report,
                enclosure_type: 'application/pdf',
                description: supplement ? String(html`<a href="${supplement}">Supplementary information (PDF)</a>`) : undefined,
            };
        });

    return {
        title: 'WMO Global Seasonal Climate Update',
        link,
        language: 'en',
        item,
    };
}
