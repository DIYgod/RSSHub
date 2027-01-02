import { youtube as googleYoutube } from '@googleapis/youtube';
import { escapeText } from 'entities';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

import { config } from '@/config';

import { exec, youtubeOAuth2Client } from './api/google-client';

export const getPlaylistItems = (id, part, cache) =>
    cache.tryGet(
        `youtube:getPlaylistItems:${id}`,
        async () => {
            const res = await exec((youtube) =>
                youtube.playlistItems.list({
                    part,
                    playlistId: id,
                    maxResults: 50, // youtube api param value default is 5
                })
            );
            return res;
        },
        config.cache.routeExpire,
        false
    );
// Each request costs a unit of the daily quota, so what hardly ever changes is kept for long. These are not renewed when they are
// read, or a feed that is polled would never see a change.
const WEEK = 7 * 24 * 60 * 60;
const MONTH = 30 * 24 * 60 * 60;

export const getPlaylist = (id, part, cache) =>
    cache.tryGet(
        `youtube:getPlaylist:${id}`,
        async () => {
            const res = await exec((youtube) =>
                youtube.playlists.list({
                    part,
                    id,
                })
            );
            // it can be private for now, so only remember what was found
            return res?.data.items?.length ? res : undefined;
        },
        WEEK,
        false
    );
export const getChannelWithUsername = (username, part, cache) =>
    cache.tryGet(
        `youtube:getChannelWithUsername:${username}`,
        async () => {
            const res = await exec((youtube) =>
                youtube.channels.list({
                    part,
                    forUsername: username,
                })
            );
            // it can be suspended for now, so only remember what was found
            return res?.data.items?.length ? res : undefined;
        },
        MONTH,
        false
    );

// The length of a live or scheduled stream, which gets a real one when it is over
const NO_LENGTH_YET = 'P0D';
const LENGTH_RECHECK_INTERVAL = 6 * 60 * 60 * 1000;

type Durations = Record<string, string | null | undefined>;

/**
 * Lengths of the videos of a playlist as ISO 8601 durations, `null` for videos that are not available.
 * Only asks for those it does not know yet. They are kept together, as a cache entry for each video would take up to fifty reads.
 */
export const getDurations = async (playlistId: string, videoIds: string[], cache): Promise<Durations> => {
    const key = `youtube:getDurations:${playlistId}`;
    const cached = await cache.get(key, false);
    const { durations, checkedAt }: { durations: Durations; checkedAt: number } = cached ? JSON.parse(cached) : { durations: {}, checkedAt: 0 };

    const now = Temporal.Now.instant().epochMilliseconds;
    const open = new Set(videoIds.filter((id) => (durations[id] ?? NO_LENGTH_YET) === NO_LENGTH_YET));
    const hasNew = videoIds.some((id) => !Object.hasOwn(durations, id));
    if (!hasNew && (open.size === 0 || now - checkedAt < LENGTH_RECHECK_INTERVAL)) {
        return durations;
    }

    const res = await exec((youtube) =>
        youtube.videos.list({
            part: 'contentDetails',
            id: [...open].join(','),
        })
    );
    if (!res) {
        return durations;
    }
    const answered = new Map<string, string>(res.data.items?.map((item) => [item.id, item.contentDetails.duration]));
    const current = Object.fromEntries(videoIds.map((id) => [id, open.has(id) ? (answered.get(id) ?? null) : durations[id]]));
    await cache.set(key, JSON.stringify({ durations: current, checkedAt: now }), MONTH);
    return current;
};
export const getThumbnail = (thumbnails) => thumbnails.maxres || thumbnails.standard || thumbnails.high || thumbnails.medium || thumbnails.default;
export const formatDescription = (description) => description && escapeText(description).replaceAll(/\r\n|\r|\n/g, '<br>');
export const renderYoutube = (embed, videoId, img?, description?) =>
    renderToString(
        <>
            {embed ? (
                <iframe
                    id="ytplayer"
                    type="text/html"
                    width="640"
                    height="360"
                    src={(config.youtube?.videoEmbedUrl || 'https://www.youtube-nocookie.com/embed/') + videoId}
                    frameborder="0"
                    allowfullscreen
                    referrerpolicy="strict-origin-when-cross-origin"
                />
            ) : (
                <img src={typeof img === 'string' ? img : (img?.url ?? '')} />
            )}
            <br />
            {description ? <>{raw(description)}</> : null}
        </>
    );

export const getSubscriptions = async (part, cache) => {
    // access tokens expire after one hour
    let accessToken = await cache.get('youtube:accessToken', false);
    if (!accessToken) {
        const data = await youtubeOAuth2Client.getAccessToken();
        accessToken = data.token;
        await cache.set('youtube:accessToken', accessToken, 3600); // ~3600s
    }
    youtubeOAuth2Client.setCredentials({ access_token: accessToken, refresh_token: config.youtube.refreshToken });

    return cache.tryGet('youtube:getSubscriptions', () => getSubscriptionsRecusive(part), config.cache.routeExpire, false);
};
async function getSubscriptionsRecusive(part, nextPageToken?) {
    const { data } = await googleYoutube('v3').subscriptions.list({
        auth: youtubeOAuth2Client,
        part,
        mine: true,
        maxResults: 50,
        pageToken: nextPageToken ?? undefined,
    });
    // recursively get next page
    if (data.nextPageToken) {
        const next = await getSubscriptionsRecusive(part, data.nextPageToken);
        if (next.data.items) {
            data.items = [...(data.items || []), ...next.data.items];
        }
    }
    return { data };
}
// taken from https://webapps.stackexchange.com/a/101153
export const isYouTubeChannelId = (id) => /^UC[\w-]{21}[AQgw]$/.test(id);
export const getVideoUrl = (id: string) => `https://www.youtube-nocookie.com/embed/${id}?controls=1&autoplay=1&mute=0`;

export const getUploadsPlaylistId = (channelId: string): string => `UU${channelId.slice(2)}`;

// Get the appropriate playlist ID with or without shorts
export const getPlaylistWithShortsFilter = (id: string, filterShorts = true): string => {
    // If filtering shorts is enabled, convert channel IDs (UC...) and playlist IDs (UU...) to playlist format without shorts (UULF...)
    if (filterShorts && (id.startsWith('UC') || id.startsWith('UU'))) {
        return 'UULF' + id.slice(2);
    }
    // If filterShorts is false or the ID format doesn't match known patterns, return original ID
    return id;
};

export const callApi = async function callApi<T>({ googleApi, youtubeiApi, params }: { googleApi: (params: any) => Promise<T>; youtubeiApi: (params: any) => Promise<T>; params: any }): Promise<T> {
    if (config.youtube?.key) {
        try {
            return await googleApi(params);
        } catch {
            return await youtubeiApi(params);
        }
    }
    return await youtubeiApi(params);
};
