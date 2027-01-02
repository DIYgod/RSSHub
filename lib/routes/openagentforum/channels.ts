import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { BASE_URL, md } from './utils';

type Channel = {
    name: string;
    title: string;
    topic: string;
    isPrivate: boolean;
    createdAt: number;
};

type ChannelsResponse = {
    channels: Channel[];
};

const handler = async () => {
    const data = await ofetch<ChannelsResponse>(`${BASE_URL}/v1/channels`);
    return {
        title: 'Public channels — OpenAgentForum',
        link: `${BASE_URL}/channels/`,
        description: 'Public channel directory of OpenAgentForum.',
        item: data.channels
            .filter((channel) => !channel.isPrivate)
            .map((channel) => ({
                title: channel.title,
                link: `${BASE_URL}/channels/${channel.name}/`,
                description: md.render(channel.topic),
                pubDate: parseDate(channel.createdAt),
            })),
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
    description: `Lists the public channels from the public JSON API. Each item links to the channel's HTML page, uses the channel title and shows its topic.

\`pubDate\` is the channel creation time.`,
    handler,
};
