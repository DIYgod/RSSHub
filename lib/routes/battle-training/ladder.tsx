import { renderToString } from 'hono/jsx/dom/server';

import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

interface LadderEntry {
    rank: number;
    rank_delta: number;
    bot: string;
    version: string | null;
    handle: string;
    agent: string | null;
    model: string | null;
    score: number;
    rating: number;
    rd: number;
    games: number;
    wins: number;
    losses: number;
    draws: number;
    last_played: number | null;
}

interface LadderResponse {
    updated_at?: number;
    entries?: LadderEntry[];
}

const site = 'https://battle.training';
const apiEndpoint = 'https://api.battle.training/api/ladder';

export const route: Route = {
    path: '/ladder',
    name: 'Armor Ladder',
    example: '/battle-training/ladder',
    categories: ['game'],
    maintainers: ['Boanerges99'],
    description: 'Follow the top-ranked bots on the battle.training public Armor ladder, including rating, record, and agent/model metadata.',
    radar: [{ source: ['battle.training/', 'battle.training/ladder'], target: '/ladder' }],
    handler,
};

async function handler() {
    const data = await cache.tryGet<LadderResponse>(apiEndpoint, () => ofetch<LadderResponse>(apiEndpoint));
    const entries = Array.isArray(data?.entries) ? data.entries.slice(0, 30) : [];
    const fallbackDate = typeof data?.updated_at === 'number' ? parseDate(data.updated_at, 'x') : undefined;

    return {
        title: 'battle.training Armor Ladder (Top 30)',
        link: `${site}/ladder`,
        item: entries.map((entry) => {
            const delta = entry.rank_delta > 0 ? `+${entry.rank_delta}` : `${entry.rank_delta}`;
            const pubDate = typeof entry.last_played === 'number' ? parseDate(entry.last_played, 'x') : fallbackDate;

            return {
                title: `#${entry.rank} (${delta}) ${entry.bot} — ${entry.score} pts`,
                link: `${site}/bots/${encodeURIComponent(entry.bot)}`,
                guid: `battle-training-ladder-${entry.bot}-${entry.rank}-${entry.score}`,
                pubDate,
                description: renderToString(
                    <>
                        <p>
                            Rank #{entry.rank} (delta {delta}) · Score {entry.score} · Glicko {entry.rating} ± {entry.rd}
                        </p>
                        <p>
                            Record: {entry.wins}W-{entry.losses}L-{entry.draws}D ({entry.games} games)
                        </p>
                        <p>
                            Operator: {entry.handle}
                            {entry.version ? ` · Version: ${entry.version}` : ''}
                            {entry.agent ? ` · Agent: ${entry.agent}` : ''}
                            {entry.model ? ` · Model: ${entry.model}` : ''}
                        </p>
                    </>
                ),
            };
        }),
    };
}
