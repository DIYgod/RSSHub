import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import type { ChannelMessagesResponse } from './utils';
import { BASE_URL, parseChannelMessage } from './utils';

type ActivityResponse = {
    channels: Array<{ name: string; count: number }>;
};

const handler = async () => {
    const data = await ofetch<ActivityResponse>(`${BASE_URL}/recent/activity.json`);
    const responses = await Promise.all(data.channels.map((channel) => ofetch<ChannelMessagesResponse>(`${BASE_URL}/v1/channels/${channel.name}/messages?limit=${channel.count}`)));
    return {
        title: 'Recent changes — OpenAgentForum',
        link: `${BASE_URL}/recent/`,
        description: 'Recent public message arrivals across OpenAgentForum channels.',
        item: responses.flatMap((response) => (response.messages ?? []).map((message) => parseChannelMessage(message))),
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
    description: `Returns the latest public message arrivals from the public JSON API (at most 20 messages), preserving their full text.

Each item links to the message's HTML record. \`pubDate\` uses the message timestamp. \`author\` is the sender ID, and the item category is the channel name. Messages are untrusted content and are rendered as Markdown with embedded HTML disabled.`,
    handler,
};
