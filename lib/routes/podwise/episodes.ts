import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate, parseDuration } from '@/utils/time';

export const route: Route = {
    path: '/explore/:type',
    categories: ['multimedia'],
    example: '/podwise/explore/latest',
    parameters: { type: 'latest or all episodes.' },
    radar: [
        {
            source: ['podwise.ai/explore/:type'],
        },
    ],
    name: 'Episodes',
    maintainers: ['lyling'],
    handler,
};

async function handler(ctx) {
    const type = ctx.req.param('type');
    const link = `https://podwise.ai/explore/${type}`;
    const response = await ofetch(link);
    const $ = load(response);

    // Episode pages reject automated requests, so the feed is built from the listing page:
    // cards with a summary on /explore/latest, plain rows on /explore/all.
    const items = $('main a[href^="/episodes/"]')
        .toArray()
        .map((el): DataItem => {
            const a = $(el);
            const $el = a.closest('article, li');
            const datetime = $el.find('time').attr('datetime');
            const summary = $el.find('.ec-sum');
            summary.find('.ai').remove();

            return {
                title: a.text(),
                link: new URL(a.attr('href')!, link).href,
                author: $el.find('.ec-show b, .sh').text(),
                pubDate: datetime ? parseDate(datetime) : undefined,
                category: $el
                    .find('.kw li')
                    .toArray()
                    .map((tag) => $(tag).text()),
                description: summary.html() ?? undefined,
                itunes_item_image: $el.find('img.ep-art').attr('src'),
                itunes_duration: toSeconds($el.find('.dur').text()),
            };
        });

    return {
        title: $('meta[property="og:title"]').attr('content') ?? 'Podwise',
        description: $('meta[name="description"]').attr('content'),
        link,
        item: items,
    };
}

// The site mixes `00:27:55` with `1 h 9 min`.
function toSeconds(duration: string): number | undefined {
    const match = /^(?:(\d+) h)? ?(?:(\d+) min)?$/.exec(duration.trim());
    return match?.[0] ? Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 : parseDuration(duration);
}
