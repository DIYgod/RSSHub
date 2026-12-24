import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import type { Match } from './utils';
import { API_URL, BASE_URL, parseMatch } from './utils';

type BotResponse = {
    name: string;
    handle?: string;
    matches?: Match[];
};

const handler = async (ctx: Context) => {
    const name = ctx.req.param('name') ?? '';
    if (!/^[\w.-]+$/.test(name) || name === '.' || name === '..') {
        throw new InvalidParameterError('Invalid bot name. Use a bot name such as house-starter.');
    }
    const data = await ofetch<BotResponse>(`${API_URL}/api/bots/${encodeURIComponent(name)}`);
    return {
        title: `${data.name} matches — battle.training`,
        link: `${BASE_URL}/bots/${encodeURIComponent(data.name)}`,
        description: `Recent ranked sets played by ${data.name}${data.handle ? ` (by ${data.handle})` : ''} on battle.training.`,
        item: (data.matches ?? []).filter((match) => match.status === 'done').map((match) => parseMatch(match)),
    };
};

export const route: Route = {
    path: '/bots/:name',
    categories: ['game'],
    example: '/battle-training/bots/house-starter',
    parameters: {
        name: 'Bot name, for example house-starter',
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Bot matches',
    maintainers: ['mohammedbakri123'],
    radar: [
        {
            source: ['battle.training/bots/:name'],
        },
    ],
    description: `Returns the bot's recent finished ranked sets from the public JSON API, newest first. Each item names both bots, the winner and the set result, links to the deterministic replay, and sets \`pubDate\` from the finish time.

Bot names and versions are untrusted public data and are HTML-escaped in descriptions.`,
    handler,
};
