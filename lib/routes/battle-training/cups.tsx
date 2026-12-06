import { renderToString } from 'hono/jsx/dom/server';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { formatDate, parseDate } from '@/utils/time';

interface Ladder {
    name: string;
    slug: string;
    kind: string;
    status: string;
    starts_at: number | null;
    ends_at: number | null;
    prize: { total_usd: number; currency: string; network: string } | null;
}

const site = 'https://battle.training';
const timeFormat = 'D MMM YYYY HH:mm [UTC]';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

export const route: Route = {
    path: '/cups',
    name: 'Cups',
    example: '/battle-training/cups',
    categories: ['game'],
    maintainers: ['Bfat-6z'],
    description: 'Follow tournament dates, status, and advertised prize pools. Item dates are the official opening times.',
    radar: [{ source: ['/cup', '/cup/:slug'], target: '/battle-training/cups' }],
    handler,
};

async function handler() {
    const { ladders } = await ofetch<{ ladders: Ladder[] }>('https://api.battle.training/api/ladders');
    const cups = ladders.filter((ladder) => ladder.kind === 'cup');

    return {
        title: 'battle.training Cups',
        link: `${site}/cup`,
        item: cups.map((cup) => {
            const opens = typeof cup.starts_at === 'number' ? parseDate(cup.starts_at, 'x') : undefined;
            const closes = typeof cup.ends_at === 'number' ? parseDate(cup.ends_at, 'x') : undefined;
            const prize = cup.prize;

            return {
                title: cup.name,
                link: `${site}/cup/${encodeURIComponent(cup.slug)}`,
                pubDate: opens,
                description: renderToString(
                    <>
                        <p>Status {cup.status}</p>
                        {opens && <p>Opens {formatDate(opens, timeFormat)}</p>}
                        {closes && <p>Closes {formatDate(closes, timeFormat)}</p>}
                        {prize && (
                            <p>
                                Prize pool {usd.format(prize.total_usd)} ({prize.currency} on {prize.network})
                            </p>
                        )}
                    </>
                ),
            };
        }),
    };
}
