import type { Context } from 'hono';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/podcasts/:id',
    categories: ['multimedia'],
    view: ViewType.Audios,
    example: '/podchaser/podcasts/the-daily-243479',
    parameters: { id: 'Podcast ID, the last part of the podcast page URL. The number at the end is also sufficient, e.g. `243479`' },
    features: {
        supportPodcast: true,
    },
    radar: [
        {
            source: ['www.podchaser.com/podcasts/:id', 'www.podchaser.com/podcasts/:id/episodes/recent'],
            target: '/podcasts/:id',
        },
    ],
    name: 'Podcast',
    maintainers: ['TonyRL'],
    handler,
    url: 'www.podchaser.com/podcasts',
};

const removeCropQuery = (url?: string) => url?.replace(/\?.*\bfit=crop\b.*/, '');

async function handler(ctx: Context) {
    const id = ctx.req.param('id')!.split('-').at(-1);
    const apiUrl = 'https://api.podchaser.com';

    const [podcast, episodes] = await Promise.all([
        cache.tryGet(`podchaser:podcast:${id}`, () => ofetch(`${apiUrl}/podcasts/${id}`)),
        ofetch(`${apiUrl}/list/episode`, {
            method: 'POST',
            body: {
                start: 0,
                count: 25,
                sort_order: 'SORT_ORDER_RECENT',
                sort_direction: 'desc',
                filters: { podcast_id: id },
            },
        }),
    ]);

    return {
        title: podcast.title,
        description: podcast.description,
        link: `https://www.podchaser.com/podcasts/${podcast.slug}-${podcast.id}`,
        language: podcast.language?.alpha2,
        image: removeCropQuery(podcast.image_url),
        itunes_author: podcast.itunes_author,
        itunes_category: podcast.categories[0]?.text,
        itunes_explicit: podcast.is_explicit,
        item: episodes.entities.map((item) => ({
            title: item.title,
            description: item.description,
            link: `https://www.podchaser.com/podcasts/${podcast.slug}-${podcast.id}/episodes/${item.slug}-${item.id}`,
            pubDate: parseDate(item.air_date),
            category: podcast.categories.map((category) => category.text),
            itunes_item_image: removeCropQuery(item.image_url || podcast.image_url),
            itunes_duration: item.length,
            enclosure_url: item.audio_url,
            enclosure_type: /\.m4a(?:\?|$)/.test(item.audio_url) ? 'audio/mp4' : 'audio/mpeg',
        })),
    };
}
