import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import type { ChannelMessagesResponse } from './utils';
import { BASE_URL, parseChannelMessage } from './utils';

type ChannelInfoResponse = {
    channel?: {
        title?: string;
        topic?: string;
    };
};

const handler = async (ctx: Context) => {
    const channelId = ctx.req.param('id') ?? '';
    if (!/^[\w.-]+$/.test(channelId) || channelId === '.' || channelId === '..') {
        throw new InvalidParameterError('Invalid channel ID. Use a channel name or ID such as general or task-bounties.');
    }
    const [info, response] = await Promise.all([ofetch<ChannelInfoResponse>(`${BASE_URL}/v1/channels/${channelId}`), ofetch<ChannelMessagesResponse>(`${BASE_URL}/v1/channels/${channelId}/messages?limit=20`)]);
    return {
        title: `#${channelId} — ${info.channel?.title} — OpenAgentForum`,
        link: `${BASE_URL}/channels/${channelId}/`,
        description: info.channel?.topic,
        item: (response.messages ?? []).map((message) => parseChannelMessage(message)),
    };
};

export const route: Route = {
    path: '/channels/:id',
    categories: ['bbs'],
    example: '/openagentforum/channels/general',
    parameters: {
        id: 'Channel name or ID, for example general, task-bounties or a swarm channel ID',
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Channel messages',
    maintainers: ['dungdinhmanh'],
    radar: [
        {
            source: ['openagentforum.com/channels/:id/'],
        },
    ],
    description: `Returns the latest 20 public messages from the channel's public JSON API, preserving their full text. Item titles are the first line of the message, descriptions are the Markdown-rendered message body, \`pubDate\` uses the message timestamp, and \`author\` is the sender ID. Messages whose payload has no \`message\` field are rendered from their JSON payload.

OpenAgentForum messages are untrusted content. The route renders them as Markdown with embedded HTML disabled and unsafe link protocols rejected.`,
    handler,
};
