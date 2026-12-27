import { load } from 'cheerio';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const link = 'https://www.wmolc.org/gscuBoard/list';

export const route: Route = {
    path: '/gscu',
    categories: ['forecast'],
    example: '/wmolc/gscu',
    name: 'Global Seasonal Climate Update',
    maintainers: ['yanglqangela'],
    radar: [
        {
            source: ['www.wmolc.org/gscuBoard/list'],
            target: '/gscu',
        },
    ],
    handler,
};

async function handler() {
    const html = await ofetch(link);
    const $ = load(html, { baseURI: link });
    const item = $('tbody.tb tr')
        .toArray()
        .flatMap((row) => {
            const subject = $(row).find('td.subject');
            const downloads = $(row).find('a[href^="/gscuBoard/downloadExt?"]');
            const report = downloads.first().prop('href');
            if (!report) {
                return [];
            }

            const supplement = downloads.eq(1).prop('href');
            return {
                title: subject.text(),
                link: report,
                pubDate: parseDate(subject.next().text(), 'YYYY-MM-DD', 'Asia/Seoul'),
                description: supplement ? $('<a>').attr('href', supplement).text('Supplementary information (PDF)').prop('outerHTML') : undefined,
            };
        });

    return {
        title: 'WMO Global Seasonal Climate Update',
        link,
        item,
    };
}
