import { renderToString } from 'hono/jsx/dom/server';

import { config } from '@/config';
import ConfigNotFoundError from '@/errors/types/config-not-found';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const baseUrl = 'https://nhentai.net';
const apiUrl = `${baseUrl}/api/v2`;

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

const getSimple = async (path: string) => {
    const { result } = await ofetch(`${apiUrl}${path}`);
    return result.map((gallery) => parseSimpleDetail(gallery));
};

const getTagId = async (key: string, slug: string) => (await ofetch(`${apiUrl}/tags/${key}/${encodeURIComponent(slug)}`)).id;

const getDetails = (cache, simples, limit) => Promise.all(simples.slice(0, limit).map((simple) => cache.tryGet(simple.link, () => getDetail(simple))));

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

const parseSimpleDetail = (gallery) => ({
    title: gallery.english_title,
    link: `${baseUrl}/g/${gallery.id}/`,
    description: `<img src="https://t.nhentai.net/${gallery.thumbnail}">`,
});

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
    const gallery = await ofetch(`${apiUrl}/galleries/${simple.link.split('/').at(-2)}`);
    const galleryImgs = gallery.pages.map((page) => `https://i.nhentai.net/${page.path}`);

    return {
        ...simple,
        title: gallery.title.japanese || gallery.title.english,
        pubDate: parseDate(gallery.upload_date * 1000),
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

export { getDetails, getSimple, getTagId, getTorrents };
