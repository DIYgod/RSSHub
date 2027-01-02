import { load } from 'cheerio';

import type { Data, Route } from '@/types';
import ofetch from '@/utils/ofetch';

const releaseNotesUrl = 'https://docs.openclaw.ai/releases';

export const route: Route = {
    path: '/releases',
    categories: ['program-update'],
    example: '/openclaw/releases',
    url: 'docs.openclaw.ai/releases',
    radar: [
        {
            source: ['docs.openclaw.ai/releases'],
            target: '/releases',
        },
    ],
    name: 'Release Notes',
    maintainers: ['xbot'],
    description: 'Each entry includes the summary from the official release notes index and a link to the full notes.',
    handler,
};

async function handler(): Promise<Data> {
    const html = await ofetch<string>(releaseNotesUrl);
    const $ = load(html);

    const items = $('main a.oc-card[href^="/releases/"]')
        .toArray()
        .map((card) => ({
            title: $(card).find('strong').first().text(),
            link: new URL(card.attribs.href, releaseNotesUrl).href,
            description: $(card).find('p').first().html() ?? undefined,
        }));

    return {
        title: 'OpenClaw Release Notes',
        link: releaseNotesUrl,
        language: 'en',
        item: items,
    };
}
