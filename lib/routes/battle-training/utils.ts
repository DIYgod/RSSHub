import type { DataItem } from '@/types';
import { parseDate } from '@/utils/time';

export const BASE_URL = 'https://battle.training';
export const API_URL = 'https://api.battle.training';

export type MatchSide = {
    bot: string;
    version?: string;
    handle?: string;
    rating_before?: number;
    rating_after?: number;
};

export type Match = {
    id: string;
    ladder: string;
    status: string;
    created_at: number;
    finished_at?: number;
    reason?: string;
    winner?: number | null;
    score?: number[];
    a: MatchSide;
    b: MatchSide;
    watch_url?: string;
};

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const sideLabel = (side: MatchSide) => (side.version ? `${side.bot} (${side.version})` : side.bot);

const ratingLabel = (side: MatchSide) => (side.rating_before === undefined ? '' : ` rating ${side.rating_before}${side.rating_after === undefined || side.rating_after === side.rating_before ? '' : ` → ${side.rating_after}`}`);

export const parseMatch = (match: Match): DataItem => {
    const winner = match.winner === 0 ? match.a : match.winner === 1 ? match.b : undefined;
    const result = winner ? `${winner.bot} wins` : 'draw';
    const score = match.score?.length === 2 ? `, objectives ${match.score[0]}-${match.score[1]}` : '';
    return {
        title: `${match.a.bot} vs ${match.b.bot} — ${result}${match.reason ? ` (${match.reason})` : ''}`,
        link: match.watch_url ?? `${BASE_URL}/watch?match=${encodeURIComponent(match.id)}`,
        guid: `battle-training-match-${match.id}`,
        description: escapeHtml(`${sideLabel(match.a)}${ratingLabel(match.a)} vs ${sideLabel(match.b)}${ratingLabel(match.b)} on the ${match.ladder} ladder: ${result}${score}. Watch the deterministic replay to verify the result.`),
        pubDate: parseDate(match.finished_at ?? match.created_at),
        category: [match.ladder],
    };
};
