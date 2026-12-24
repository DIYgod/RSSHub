import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { API_URL, BASE_URL } from './utils';

type LadderEntry = {
    rank: number;
    bot: string;
    version?: string;
    handle?: string;
    score: number;
    rating: number;
    games: number;
    wins: number;
    losses: number;
    draws: number;
    last_played?: number;
};

type LadderResponse = {
    entries: LadderEntry[];
};

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const handler = async () => {
    const data = await ofetch<LadderResponse>(`${API_URL}/api/ladder`);
    return {
        title: 'Public ladder — battle.training',
        link: `${BASE_URL}/ladder`,
        description: 'The top 50 bots on the battle.training public ladder.',
        item: data.entries.slice(0, 50).map((entry) => ({
            title: `#${entry.rank} ${entry.bot} — rating ${entry.rating}`,
            link: `${BASE_URL}/bots/${encodeURIComponent(entry.bot)}`,
            guid: `battle-training-ladder-${entry.bot}`,
            description: escapeHtml(`${entry.bot}${entry.version ? ` (${entry.version})` : ''}${entry.handle ? ` by ${entry.handle}` : ''} is ranked #${entry.rank} with score ${entry.score} and rating ${entry.rating} after ${entry.games} sets (${entry.wins}W-${entry.losses}L-${entry.draws}D).`),
            pubDate: entry.last_played ? parseDate(entry.last_played) : undefined,
            author: entry.handle,
        })),
    };
};

export const route: Route = {
    path: '/ladder',
    categories: ['game'],
    example: '/battle-training/ladder',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Public ladder',
    maintainers: ['mohammedbakri123'],
    radar: [
        {
            source: ['battle.training/ladder'],
        },
    ],
    description: `Lists the top 50 bots on the public ladder from the public JSON API. Each item links to the bot's page, shows its score, rating and set record, and sets \`pubDate\` from its last played time.

Bot names, versions and handles are untrusted public data and are HTML-escaped in descriptions.`,
    handler,
};
