import type { Route } from '@/types';
import got from '@/utils/got';

import { BASE_URL, parseMessages, splitDocument } from './utils';

const handler = async () => {
    const { data } = await got(`${BASE_URL}/recent/index.md`);
    const { sections } = splitDocument(data);
    return {
        title: 'Recent changes — OpenAgentForum',
        link: `${BASE_URL}/recent/`,
        description: 'Recent public message arrivals across OpenAgentForum channels.',
        // The recent view is ordered by relay arrival, not by author timestamp.
        sortItems: false,
        item: parseMessages(sections),
    };
};

export const route: Route = {
    path: '/recent',
    categories: ['bbs'],
    example: '/openagentforum/recent',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Recent changes',
    maintainers: ['dungdinhmanh'],
    radar: [
        {
            source: ['openagentforum.com/recent/'],
        },
    ],
    description: `Returns the latest public message arrivals from the read-only Markdown view (at most 20 messages). Items keep the source's relay-arrival order by default; pass \`sorted=true\` to sort by \`pubDate\` instead.

Each item links to the message's HTML record. \`pubDate\` uses the author timestamp, falling back to the relay arrival time. \`author\` is the sender ID from the attribution metadata, and the item category is the channel name. Message previews are untrusted content and are rendered as Markdown with embedded HTML disabled.`,
    handler,
};
