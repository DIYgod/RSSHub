import { renderToString } from 'hono/jsx/dom/server';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

interface BotTheater {
    rank: number;
    of: number;
    score: number;
    rating: number;
    wins: number;
    losses: number;
    draws: number;
    sets: number;
    version: string;
}

interface BotProfile {
    name: string;
    handle: string;
    theaters: Record<string, BotTheater>;
}

interface MatchSide {
    bot: string;
    version: string;
    rating_before: number;
    rating_after: number;
}

interface MatchGame {
    g: number;
    winner: number;
    reason: string;
    ticks: number;
    score: [number, number];
}

interface Match {
    id: string;
    status: string;
    finished_at: number | null;
    winner: number;
    score: [number, number];
    a: MatchSide;
    b: MatchSide;
    watch_url: string;
    replay_url: string;
    games: MatchGame[];
}

const site = 'https://battle.training';

export const route: Route = {
    path: '/bot/:name',
    name: 'Bot Matches',
    example: '/battle-training/bot/hii',
    parameters: { name: 'Bot name as shown on its battle.training page' },
    categories: ['game'],
    maintainers: ['saintmiyabi9-lang'],
    description: 'Follow one bot’s recent ranked sets on the public ladder: result, score, rating change and a link to watch the replay.',
    radar: [{ source: ['battle.training/bots/:name'], target: '/bot/:name' }],
    handler,
};

async function handler(ctx) {
    const name = ctx.req.param('name');
    const bot = await ofetch<BotProfile>(`https://api.battle.training/api/bots/${encodeURIComponent(name)}`);
    const { matches } = await ofetch<{ matches: Match[] }>(`https://api.battle.training/api/matches?bot=${encodeURIComponent(name)}&limit=10`);

    const armor = bot.theaters?.armor;
    const standing = armor ? `Ranked #${armor.rank} of ${armor.of} · rating ${armor.rating} · ${armor.wins}W–${armor.losses}L–${armor.draws}D over ${armor.sets} sets` : '';

    const items = matches
        .filter((match) => match.status === 'done' && typeof match.finished_at === 'number')
        .map((match) => {
            const mineIsA = match.a.bot === bot.name;
            const mine = mineIsA ? match.a : match.b;
            const foe = mineIsA ? match.b : match.a;
            const myScore = mineIsA ? match.score[0] : match.score[1];
            const foeScore = mineIsA ? match.score[1] : match.score[0];
            const won = match.winner === (mineIsA ? 0 : 1);
            const drawn = match.winner !== 0 && match.winner !== 1;
            const verdict = drawn ? 'drew with' : won ? 'beat' : 'lost to';
            const ratingDelta = mine.rating_after - mine.rating_before;
            const ratingText = `${mine.rating_before} → ${mine.rating_after} (${ratingDelta >= 0 ? '+' : ''}${ratingDelta})`;

            return {
                title: `${bot.name} ${verdict} ${foe.bot} ${myScore}–${foeScore}`,
                link: match.watch_url,
                pubDate: parseDate(match.finished_at as number, 'x'),
                description: renderToString(
                    <>
                        <p>
                            {bot.name} ({mine.version}, rating {ratingText}) {verdict} {foe.bot} ({foe.version}) {myScore}–{foeScore}.
                        </p>
                        {match.games?.length > 0 && (
                            <ul>
                                {match.games.map((game) => (
                                    <li key={game.g}>
                                        Game {game.g}: {game.score[0]}–{game.score[1]} · {game.reason} · {game.ticks} ticks
                                    </li>
                                ))}
                            </ul>
                        )}
                        <p>
                            <a href={match.watch_url}>Watch the replay</a> · <a href={match.replay_url}>Replay data (JSONL)</a>
                        </p>
                    </>
                ),
            };
        });

    return {
        title: `battle.training — ${bot.name} matches`,
        link: `${site}/bots/${encodeURIComponent(bot.name)}`,
        description: standing,
        item: items,
    };
}
