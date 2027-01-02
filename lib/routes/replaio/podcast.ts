import { load } from 'cheerio';
import type { Context } from 'hono';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/podcasts/:id',
    categories: ['multimedia'],
    view: ViewType.Audios,
    example: '/replaio/podcasts/global-news-podcast-skexBv',
    parameters: { id: 'Podcast ID, the last part of the podcast page URL' },
    features: {
        supportPodcast: true,
    },
    radar: [
        {
            source: ['replaio.com/podcasts/:id', 'replaio.com/:lang/podcasts/:id'],
            target: '/podcasts/:id',
        },
    ],
    name: 'Podcast',
    maintainers: ['TonyRL'],
    handler,
    url: 'replaio.com/podcasts',
};

async function handler(ctx: Context) {
    const link = `https://replaio.com/podcasts/${ctx.req.param('id')}`;

    const response = await ofetch(link);
    const $ = load(response);
    const podcast = JSON.parse($('script[type="application/ld+json"]:contains("PodcastSeries")').text());

    return {
        title: podcast.name,
        description: $('p.max-w-xl.leading-relaxed').text(),
        link,
        language: podcast.inLanguage,
        image: podcast.image,
        itunes_author: podcast.author?.name,
        itunes_category: podcast.genre,
        item: $('#episodes .js-play-episode')
            .toArray()
            .map((item) => {
                const $item = $(item);
                const mediaUrl = $item.attr('data-audio')!;
                const audioType = /\.m4a(?:\?|$)/.test(mediaUrl) ? 'audio/mp4' : 'audio/mpeg';
                return {
                    title: $item.attr('data-title')!,
                    description: $item.closest('details').find('p').html() ?? undefined,
                    link: `${link}#${$item.attr('data-episode-id')}`,
                    pubDate: parseDate($item.attr('data-date')!, 'DD.MM.YYYY'),
                    category: [$item.attr('data-category')!],
                    itunes_item_image: podcast.image,
                    itunes_duration: $item.attr('data-duration'),
                    enclosure_url: mediaUrl,
                    enclosure_type: $item.attr('data-media-type') === 'video' ? 'video/mp4' : audioType,
                };
            }),
    };
}
