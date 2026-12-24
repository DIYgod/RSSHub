import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import type { Match } from './utils';
import { API_URL, BASE_URL, parseMatch } from './utils';

type MatchesResponse = {
    matches: Match[];
};

const handler = async () => {
    const data = await ofetch<MatchesResponse>(`${API_URL}/api/matches?limit=50`);
    return {
        title: 'Latest matches — battle.training',
        link: `${BASE_URL}/watch`,
        description: 'The latest finished ranked sets on battle.training, newest first. Each item links to the verifiable replay.',
        item: data.matches.filter((match) => match.status === 'done').map((match) => parseMatch(match)),
    };
};

export const route: Route = {
    path: '/matches',
    categories: ['game'],
    example: '/battle-training/matches',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Latest matches',
    maintainers: ['mohammedbakri123'],
    radar: [
        {
            source: ['battle.training/watch'],
        },
    ],
    description: `Returns the latest finished ranked sets from the public JSON API, newest first. Each item names both bots, the winner and the set result, links to the deterministic replay, and sets \`pubDate\` from the finish time.

Bot names and versions are untrusted public data and are HTML-escaped in descriptions.`,
    handler,
};
