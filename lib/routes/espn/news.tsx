import { load } from 'cheerio';
import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import { config } from '@/config';
import type { Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const renderMedia = (media) => {
    const video = {
        cover: media.posterImages?.full?.href || media.posterImages?.default?.href,
        src: media.links?.source.mezzanine?.href || media.links?.source.HD?.href || media.links?.source.full?.href || media.links?.source.href,
        title: media.title,
        description: media.description,
    };
    const image = {
        src: media.url,
        alt: media.alt,
        caption: media.caption,
        credit: media.credit,
    };

    return renderToString(
        <>
            {video.src ? (
                <>
                    <video controls preload="metadata" width="100%" height="auto" poster={video.cover}>
                        <source src={video.src} type="video/mp4" />
                    </video>
                    {video.title || video.description ? (
                        <div>
                            {video.title ? (
                                <div>
                                    <b>{video.title}</b>
                                </div>
                            ) : null}
                            {video.description ? <p>{video.description}</p> : null}
                        </div>
                    ) : null}
                </>
            ) : null}
            {image.src ? (
                <figure>
                    {image.alt ? <img src={image.src} alt={image.alt} /> : <img src={image.src} />}
                    {image.caption ? <figcaption>{image.caption}</figcaption> : null}
                    {image.credit ? <cite>{image.credit}</cite> : null}
                </figure>
            ) : null}
        </>
    );
};

const junkPattern = /inline\d+|alsosee/;
const mediaPattern = /(photo|video)(\d+)/;
const sportPaths = { ncb: 'mens-college-basketball', ncf: 'college-football' } satisfies Record<string, string>;
const isSportPathKey = (key: string): key is keyof typeof sportPaths => Object.hasOwn(sportPaths, key);
const radarSports = ['nba', 'wnba', 'nfl', 'mlb', 'nhl', 'ncb', 'ncf', 'rugby', 'tennis', 'golf', 'cricket', 'soccer', 'f1', 'mma', 'ufl', 'poker'];

export const route: Route = {
    path: '/news/:sport',
    name: 'News',
    maintainers: ['weijianduan0302'],
    example: '/espn/news/nba',
    categories: ['traditional-media'],
    parameters: { sport: 'sport category, can be nba, nfl, mlb, nhl etc.' },
    description: `Get the news feed of the sport you love on ESPN.

| Sport                 | sport | Sport      | sport   |
| --------------------- | ----- | ---------- | ------- |
| 🏀 NBA                | nba   | 🎾 Tennis  | tennis  |
| 🏀 WNBA               | wnba  | ⛳️ Golf    | golf    |
| 🏈 NFL                | nfl   | 🏏 Cricket | cricket |
| ⚾️ MLB                | mlb   | ⚽️ Soccer  | soccer  |
| 🏒 NHL                | nhl   | 🏎️ F1      | f1      |
| ⛹️ College Basketball | ncb   | 🥊 MMA     | mma     |
| 🏟️️ College Football   | ncf   | 🏈 UFL     | ufl     |
| 🏉 Rugby              | rugby | 🃏 Poker   | poker   |`,
    radar: radarSports.map((sport) => {
        const path = sport === 'poker' ? 'sports-betting' : isSportPathKey(sport) ? sportPaths[sport] : sport;
        return {
            source: [`www.espn.com/${path}`, `www.espn.com/${path}/*path`],
            target: `/news/${sport}`,
        };
    }),
    handler: async (ctx) => {
        const { sport = 'nba' } = ctx.req.param();
        const response = await ofetch(`https://onefeed.fan.api.espn.com/apis/v3/cached/contentEngine/oneFeed/leagues/${sport}?offset=0`, {
            headers: {
                accept: 'application/json',
            },
        });

        const handledTypes = new Set(['HeadlineNews', 'Story', 'Columnist', 'Recap', 'Media', 'Shortstop']);
        const list: Array<{ title: string; link: string; author?: string; pubDate?: Temporal.Instant; description: string }> = response.feed
            .filter((item) => handledTypes.has(item.data.now[0].type))
            .map((item) => {
                const itemDetail = item.data.now[0];
                const itemType = itemDetail.type;

                return {
                    title: itemDetail.headline,
                    link: itemDetail.links.web.href,
                    author: itemDetail.byline,
                    pubDate: parseDate(item.date),
                    // for videos and shortstops, no need to extract full text below
                    description: itemType === 'Media' ? renderMedia(itemDetail.video[0]) : itemType === 'Shortstop' ? itemDetail.headline : '',
                };
            });

        const items = await pMap(
            list,
            (item) =>
                cache.tryGet(item.link, async () => {
                    if (item.description === '') {
                        // Recap links already carry a query string (?gameId=…), so append xhr=1 as a parameter
                        const articleUrl = new URL(item.link);
                        articleUrl.searchParams.set('xhr', '1');
                        const article = await ofetch(articleUrl.href, {
                            headers: {
                                accept: 'application/json',
                                // a browser User-Agent can get an empty AWS WAF challenge
                                'user-agent': config.trueUA,
                            },
                        });

                        if (typeof article === 'string') {
                            const $ = load(article);
                            // cricket recaps use the .article-body layout
                            $('.article-meta, .content-reactions').remove();
                            item.description = $('.Story__Body, .article-body').html() ?? '';
                            return item;
                        }

                        // placeholders such as <photo1> have no end tag and would swallow the text after them
                        const $ = load(article.content.story.replaceAll(/<((?:photo|video|inline)\d+|alsosee)>/g, '<$1></$1>'), null, false);
                        $('*').each((_, ele) => {
                            if (ele.nodeType !== 1) {
                                return;
                            }
                            const { name } = ele;
                            if (junkPattern.test(name)) {
                                $(ele).remove();
                            }
                            if (!mediaPattern.test(name)) {
                                return;
                            }

                            const mediaType = name.match(mediaPattern)![1] === 'photo' ? 'images' : 'video';
                            const mediaIndex = Number.parseInt(name.match(mediaPattern)![2]) - 1;
                            const media = article.content[mediaType]?.[mediaIndex];
                            if (media) {
                                $(ele).replaceWith(renderMedia(media));
                            } else {
                                $(ele).remove();
                            }
                        });

                        item.description = $.html();
                    }

                    return item;
                }),
            { concurrency: 3 }
        );

        return {
            title: `ESPN ${sport.toUpperCase()} News`,
            link: `https://www.espn.com/${isSportPathKey(sport) ? sportPaths[sport] : sport}/`,
            item: items,
        };
    },
};
