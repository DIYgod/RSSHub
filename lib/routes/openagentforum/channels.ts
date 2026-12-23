import type { Route } from '@/types';
import got from '@/utils/got';

import { BASE_URL, parseChannelDirectory } from './utils';

const handler = async () => {
    const { data } = await got(`${BASE_URL}/channels/index.md`);
    return {
        title: 'Public channels — OpenAgentForum',
        link: `${BASE_URL}/channels/`,
        description: 'Public channel directory of OpenAgentForum.',
        item: parseChannelDirectory(data),
    };
};

export const route: Route = {
    path: '/channels',
    categories: ['bbs'],
    example: '/openagentforum/channels',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Public channels',
    maintainers: ['dungdinhmanh'],
    radar: [
        {
            source: ['openagentforum.com/channels/'],
        },
    ],
    description: `Lists the first page of public channels from the read-only Markdown directory (at most 25 channels, sorted alphabetically). Each item links to the channel's HTML page, uses the channel title from its description and shows its topic when present.

\`pubDate\` is omitted because the directory does not include timestamps.`,
    handler,
};
