import { renderToString } from 'hono/jsx/dom/server';

import { config } from '@/config';
import ConfigNotFoundError from '@/errors/types/config-not-found';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';
import { isOnSite } from '@/utils/valid-host';

const baseUrl = 'https://nhentai.net';
// The website's pages sit behind an interactive Cloudflare challenge that a headless browser cannot pass; the public API does not.
const apiBaseUrl = `${baseUrl}/api/v2`;
// The API asks clients to identify themselves with a descriptive User-Agent.
const apiOptions = { headers: { 'User-Agent': config.trueUA } };

interface GalleryListItem {
    id: number;
    english_title: string;
    thumbnail: string;
}

interface GalleryDetail {
    title: { english: string; japanese?: string | null };
    upload_date: number;
    pages: Array<{ path: string }>;
}

const getCookie = async (username, password, cache) => {
    const loginUrl = 'https://nhentai.net/login/';
    const cacheKey = 'nhentai:cookie';

    const cachedCookie = await cache.get(cacheKey);
    if (cachedCookie) {
        const { cookie, time } = JSON.parse(cachedCookie);
        const now = Temporal.Now.instant().epochMilliseconds;
        if (now - time < 86400 * 3 * 1000) {
            // 不考虑缓存过期的话，有效期最多允许3天
            return cookie;
        }
    }

    const loginPage = await ofetch.raw(loginUrl);
    const csrfTokenMiddleware = loginPage._data.match(/name="csrfmiddlewaretoken" value="(.*?)"/)[1];
    const csrfTokenCookie = loginPage.headers
        .getSetCookie()
        .map((c) => c.split(';', 1)[0])
        .join('; ');

    const login = await ofetch.raw(loginUrl, {
        method: 'POST',
        headers: {
            referer: loginUrl,
            cookie: csrfTokenCookie,
        },
        body: new URLSearchParams({
            csrfmiddlewaretoken: csrfTokenMiddleware,
            username_or_email: username,
            password,
            next: '',
        }),
        redirect: 'manual',
    });

    if (login.status !== 302) {
        cache.set(
            cacheKey,
            JSON.stringify({
                cookie: '',
                time: Temporal.Now.instant().epochMilliseconds,
            })
        );
        return '';
    }

    const userTokenCookie = login.headers
        .getSetCookie()
        .map((c) => c.split(';', 1)[0])
        .join('; ');

    cache.set(
        cacheKey,
        JSON.stringify({
            cookie: userTokenCookie,
            time: Temporal.Now.instant().epochMilliseconds,
        })
    );

    return userTokenCookie;
};

const getImageServer = async () => {
    const { image_servers } = await cache.tryGet('nhentai:cdn', () => ofetch<{ image_servers: string[] }>(`${apiBaseUrl}/cdn`, apiOptions));
    return image_servers[0];
};

const getGalleries = async (path: string) => {
    const [{ result }, imageServer] = await Promise.all([ofetch<{ result: GalleryListItem[] }>(`${apiBaseUrl}${path}`, apiOptions), getImageServer()]);
    return result.map((gallery) => parseSimpleDetail(gallery, imageServer));
};

const getTagGalleries = async (key: string, slug: string) => {
    const tag = await ofetch<{ id: number }>(`${apiBaseUrl}/tags/${key}/${encodeURIComponent(slug)}`, apiOptions);
    return getGalleries(`/galleries/tagged?tag_id=${tag.id}`);
};

// the keyword is passed as is, so `+` still stands for a space like in the website's search URL
const searchGalleries = (query: string) => getGalleries(`/search?query=${query}`);

const getDetails = (cache, simples, limit) =>
    Promise.all(
        simples.slice(0, limit).map((simple) =>
            // only follow links on the site itself
            isOnSite(simple.link, 'nhentai.net') ? cache.tryGet(simple.link, () => getDetail(simple)) : simple
        )
    );

const getTorrents = async (cache, simples, limit) => {
    if (!config.nhentai || !config.nhentai.username || !config.nhentai.password) {
        throw new ConfigNotFoundError('nhentai RSS with torrents is disabled due to the lack of <a href="https://docs.rsshub.app/deploy/config#route-specific-configurations">relevant config</a>');
    }
    const cookie = await getCookie(config.nhentai.username, config.nhentai.password, cache);
    if (!cookie) {
        throw new ConfigNotFoundError('Invalid username (or email) or password for nhentai torrent download');
    }
    return getTorrentWithCookie(cache, simples, cookie, limit);
};
const getTorrentWithCookie = (cache, simples, cookie, limit) =>
    Promise.all(
        simples
            // only send the session cookie to the site itself
            .filter((simple) => new URL(simple.link).origin === baseUrl)
            .slice(0, limit)
            .map((simple) => cache.tryGet(simple.link + 'download', () => getTorrent(simple, cookie)))
    );

const parseSimpleDetail = (gallery: GalleryListItem, imageServer: string) => {
    // the first page in full size instead of the small thumbnail
    const highResoThumbPath = gallery.thumbnail.replace('thumb', '1').replace(/\.(jpg|png|gif|webp)\.webp$/, '.$1');
    return {
        title: gallery.english_title,
        link: `${baseUrl}/g/${gallery.id}/`,
        description: `<img src="${imageServer}/${highResoThumbPath}">`,
    };
};

const getTorrent = async (simple, cookie) => {
    const { link } = simple;
    const response = await ofetch(link + 'download', {
        headers: { Cookie: cookie },
    });
    return {
        ...simple,
        enclosure_url: response,
        enclosure_type: 'application/x-bittorrent',
    };
};

const getDetail = async (simple) => {
    const id = simple.link.match(/\/g\/(\d+)\//)![1];
    const [gallery, imageServer] = await Promise.all([ofetch<GalleryDetail>(`${apiBaseUrl}/galleries/${id}`, apiOptions), getImageServer()]);
    const galleryImgs = gallery.pages.map((page) => `${imageServer}/${page.path}`);

    return {
        ...simple,
        title: gallery.title.japanese || gallery.title.english,
        pubDate: parseDate(gallery.upload_date, 'X'),
        description: renderDescription(galleryImgs.length, galleryImgs),
    };
};

const renderDescription = (length: number, images: string[]): string =>
    renderToString(
        <>
            <h1>{length} pages</h1>
            <br />
            {images.map((image, index) => (
                <span key={`${image}-${index}`}>
                    <img src={image} />
                    <br />
                </span>
            ))}
        </>
    );

export { getDetails, getTagGalleries, getTorrents, searchGalleries };
