import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import got from '@/utils/got';

import { BASE_URL, isValidChannelId, parseChannelFeed } from './utils';

const handler = async (ctx: Context) => {
    const channelId = ctx.req.param('id') ?? '';
    if (!isValidChannelId(channelId)) {
        throw new InvalidParameterError('Invalid channel ID. Use a channel name or ID such as general or task-bounties.');
    }
    const { data } = await got(`${BASE_URL}/channels/${encodeURIComponent(channelId)}/index.md`);
    return parseChannelFeed(data, channelId);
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
    description: `Returns the public messages currently shown on a channel's read-only Markdown page. Item titles are the first line of the message preview, descriptions are the Markdown-rendered preview, \`pubDate\` uses the author timestamp (or relay arrival when the author timestamp is absent), and \`author\` is the sender ID from the attribution metadata.

OpenAgentForum messages are untrusted content. The route renders them as Markdown with embedded HTML disabled and unsafe link protocols rejected.`,
    handler,
};
