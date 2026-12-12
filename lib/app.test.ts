import { http, HttpResponse } from 'msw';
import Parser from 'rss-parser';
import undici from 'undici';
import { describe, expect, it, vi } from 'vitest';

import app from '@/app';
import { config } from '@/config';
import server from '@/setup.test';
import { parseDate } from '@/utils/time';

describe('index', () => {
    it('exports app entrypoint', () => {
        expect(app.request).toBeInstanceOf(Function);
    });

    it('serve index', async () => {
        const res = await app.request('/');
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('Welcome to RSSHub!');
    });
});

describe('request-rewriter', () => {
    it('should rewrite request', async () => {
        const fetchSpy = vi.spyOn(undici, 'fetch');
        await app.request('/test/httperror');

        // headers
        const request = fetchSpy.mock.lastCall?.[0];
        if (!(request instanceof undici.Request)) {
            throw new TypeError('the rewriter did not call undici fetch with a Request');
        }
        expect(request.headers.get('user-agent')).toMatch(/Chrome/);
    });
});

describe('route parameters', () => {
    it('should keep a decoded path parameter inside its upstream path segment', async () => {
        const requestedPaths: string[] = [];
        server.use(
            http.get('https://api.github.com/*', ({ request }) => {
                requestedPaths.push(new URL(request.url).pathname);
                return HttpResponse.json([]);
            })
        );

        // Hono decodes %2F, so the route must re-encode :user before building the API URL
        await app.request('/github/repos/..%2Fuser');

        expect(requestedPaths).toEqual(['/users/..%2Fuser/repos']);
    });
});

const parser = new Parser();

it('keeps news and blog articles with their bodies and applies the requested order and limit', async () => {
    const news = 'https://news.creaders.net/us/2026/12/03/1.html';
    const blog = 'https://blog.creaders.net/u/1/202612/2.html';
    const pages = new Map([
        [
            'https://news.creaders.net/headline/',
            `<ul class="newslist"><li><a></a><a href="${news}">News</a><time>2026-12-03 21:00</time></li><li class="hr"></li><li><a></a><a href="null">Unavailable</a></li><li><a></a><a href="javascript:void(0);" onclick="newsnlink(2,'${blog}')">Blog</a><time>2026-12-03 22:00</time></li></ul>`,
        ],
        [news, '<div id="newsContent"><p>News body</p></div>'],
        [blog, '<table><tr><td class="diary_content"><p>Blog body</p></td></tr></table>'],
    ]);
    server.use(...[...pages].map(([url, html]) => http.get(url, () => HttpResponse.html(html))));
    const feed = async (query: string) => {
        const response = await app.request(`/creaders/headline?${query}`);
        expect(response.status).toBe(200);
        return (await parser.parseString(await response.text())).items;
    };
    const expectedNews = { title: 'News', link: news, content: '<p>News body</p>' };
    const expectedBlog = { title: 'Blog', link: blog, content: '<p>Blog body</p>' };
    expect(await feed('sorted=false')).toMatchObject([expectedNews, expectedBlog]);
    expect(await feed('limit=1')).toMatchObject([expectedBlog]);
});

it('loads GameKee article bodies from a protocol-relative CDN address', async () => {
    const cdn = '//api-cdn.gamekee.com/wiki2.0/pro/50388/content/999001.json?v=1';
    let cdnUrl = '';
    let cdnReferer = '';
    server.use(
        http.get('https://www.gamekee.com/v1/index/newsList', () => HttpResponse.json({ code: 0, data: [{ id: 999001, title: 'CDN', created_at: 1_764_800_000 }] })),
        http.get('https://www.gamekee.com/v1/content/detail/999001', () =>
            HttpResponse.json({
                code: 0,
                data: { editor_type: 1, content: '', content_json: '', content_cdn: cdn, user: { username: 'gk' }, updated_at: 1_764_800_000 },
            })
        ),
        http.get('https://api-cdn.gamekee.com/wiki2.0/pro/50388/content/999001.json', ({ request }) => {
            cdnUrl = request.url;
            cdnReferer = request.headers.get('referer') ?? '';
            if (cdnReferer !== 'https://www.gamekee.com/') {
                return new HttpResponse(null, { status: 567 });
            }
            return HttpResponse.json({ content: [{ type: 'paragraph', children: [{ text: 'CDN body' }] }] });
        })
    );
    const response = await app.request('/gamekee/news?limit=1');
    expect(response.status).toBe(200);
    expect(cdnUrl).toBe(`https:${cdn}`);
    expect(cdnReferer).toBe('https://www.gamekee.com/');
    expect((await parser.parseString(await response.text())).items).toMatchObject([{ title: 'CDN', content: '<p>CDN body</p>' }]);
});

it('loads GamerSky lists without a GamerSky referer', async () => {
    const rejectOwnReferer = (body: string) => (({ request }) => (new URL(request.headers.get('referer')!).hostname.endsWith('gamersky.com') ? HttpResponse.error() : HttpResponse.text(body))) satisfies Parameters<typeof http.get>[1];
    const article = 'https://www.gamersky.com/news/202612/1.shtml';
    const list = JSON.stringify({ body: `<li><a class="tt" href="${article}">News</a><div class="time">2026-12-12 11:37</div></li>` });
    const activity = JSON.stringify({
        body: '<div class="cmt-list" data-time="2026-12-12 11:37"><a class="uname" href="https://i.gamersky.com/u/1/">User</a><div class="qzcmt-content-tit"><a href="https://club.gamersky.com/activity/1">Post</a></div></div>',
    });
    server.use(
        http.get('https://db2.gamersky.com/LabelJsonpAjax.aspx', rejectOwnReferer(`(${list});`)),
        http.get('https://i.gamersky.com/u/api/v2/GetUserContent', rejectOwnReferer(`(${activity});`)),
        http.get('https://club.gamersky.com/activity/1', rejectOwnReferer('<div class="qzcmt-content-txt"><p>Post body</p></div>')),
        http.get(article, () => HttpResponse.html('<div class="Mid2L_con"><p>News body</p></div>'))
    );
    const items = async (path: string) => {
        const response = await app.request(path);
        expect(response.status).toBe(200);
        return (await parser.parseString(await response.text())).items;
    };
    expect(await items('/gamersky/news/pc')).toMatchObject([{ title: 'News', link: article, content: '<p>News body</p>' }]);
    expect(await items('/gamersky/user/1/detail')).toMatchObject([{ title: 'Post', link: 'https://club.gamersky.com/activity/1', content: '<p>Post body</p>' }]);
});

it('titles Xueqiu posts without a title after their text', async () => {
    const post = { title: '', text: '<b>Post</b> text', description: '<b>Post</b> text', created_at: 1_764_800_000_000, target: '/1/2', user: { screen_name: 'User' } };
    server.use(
        http.get('https://www.xueqiu.com/', () => HttpResponse.html('')),
        http.get('https://api.xueqiu.com/statuses/hots.json', () => HttpResponse.json([post])),
        http.get('https://api.xueqiu.com/favorites.json', () => HttpResponse.json({ list: [post] })),
        http.get('https://api.xueqiu.com/statuses/original/show.json', () => HttpResponse.json({ user: post.user }))
    );
    const items = async (path: string) => {
        const response = await app.request(path);
        expect(response.status).toBe(200);
        return (await parser.parseString(await response.text())).items;
    };
    expect(await items('/xueqiu/hots')).toMatchObject([{ title: 'Post text', link: 'https://xueqiu.com/1/2' }]);
    expect(await items('/xueqiu/favorite/1')).toMatchObject([{ title: 'Post text', link: 'https://xueqiu.com/1/2' }]);
});

it('builds nhentai feeds from the v2 API', async () => {
    server.use(
        http.get('https://nhentai.net/api/v2/cdn', () => HttpResponse.json({ image_servers: ['https://i1.nhentai.net'] })),
        http.get('https://nhentai.net/api/v2/tags/language/chinese', () => HttpResponse.json({ id: 29963 })),
        http.get('https://nhentai.net/api/v2/galleries/tagged', ({ request }) =>
            HttpResponse.json({ result: new URL(request.url).searchParams.get('tag_id') === '29963' ? [{ id: 999001, english_title: 'Gallery', thumbnail: 'galleries/9/thumb.webp' }] : [] })
        ),
        http.get('https://nhentai.net/api/v2/galleries/999001', () => HttpResponse.json({ title: { english: 'Gallery', japanese: 'ギャラリー' }, upload_date: 1_764_800_000, pages: [{ path: 'galleries/9/1.webp' }] }))
    );
    const feed = async (path: string) => {
        const response = await app.request(path);
        expect(response.status).toBe(200);
        return (await parser.parseString(await response.text())).items;
    };
    const link = 'https://nhentai.net/g/999001/';
    expect(await feed('/nhentai/index/language/chinese')).toMatchObject([{ title: 'Gallery', link, content: expect.stringContaining('<img src="https://i1.nhentai.net/galleries/9/1.webp"') }]);
    expect(await feed('/nhentai/index/language/chinese/detail')).toMatchObject([{ title: 'ギャラリー', link, content: expect.stringContaining('<img src="https://i1.nhentai.net/galleries/9/1.webp"') }]);
});

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

const requestRoute = async (path: string, hop = 0): Promise<Response> => {
    const response = await app.request(path);
    const location = response.headers.get('location');
    if (redirectStatuses.has(response.status) && location && hop < 5) {
        return requestRoute(location, hop + 1);
    }
    return response;
};

process.env.ALLOW_USER_SUPPLY_UNSAFE_DOMAIN = 'true';

const routes = {
    '/test/:id': '/test/1',
};
if (process.env.FULL_ROUTES_TEST) {
    const { namespaces } = await import('@/registry');
    for (const namespace in namespaces) {
        for (const route in namespaces[namespace].routes) {
            const requireConfig = namespaces[namespace].routes[route].features?.requireConfig;
            let configs;
            if (Array.isArray(requireConfig)) {
                configs = requireConfig
                    .filter((config) => !config.optional)
                    .map((config) => config.name)
                    .filter((name) => name !== 'ALLOW_USER_SUPPLY_UNSAFE_DOMAIN');
            }
            if (namespaces[namespace].routes[route].example && !configs?.length) {
                routes[`/${namespace}${route}`] = namespaces[namespace].routes[route].example;
            }
        }
    }
}

async function checkRSS(response) {
    const checkDate = (date) => {
        expect(date).toEqual(expect.any(String));
        const age = Temporal.Now.instant().epochMilliseconds - parseDate(date)!.epochMilliseconds;
        expect(age).toBeGreaterThan(-1000 * 60 * 60 * 24 * 5);
        expect(age).toBeLessThan(1000 * 60 * 60 * 24 * 30 * 12 * 10);
    };

    const parsed = await parser.parseString(await response.text());

    expect(parsed).toEqual(expect.any(Object));
    expect(parsed.title).toEqual(expect.any(String));
    expect(parsed.title).not.toBe('RSSHub');
    expect(parsed.description).toEqual(expect.any(String));
    expect(parsed.link).toEqual(expect.any(String));
    expect(parsed.lastBuildDate).toEqual(expect.any(String));
    expect(parsed.ttl).toEqual(Math.trunc(config.cache.routeExpire / 60) + '');
    expect(parsed.items).toEqual(expect.any(Array));
    checkDate(parsed.lastBuildDate);

    // check items
    const guids: Array<string | undefined> = [];
    for (const item of parsed.items) {
        expect(item).toEqual(expect.any(Object));
        expect(item.title).toEqual(expect.any(String));
        expect(item.link).toEqual(expect.any(String));
        expect(item.content).toEqual(expect.any(String));
        expect(item.guid).toEqual(expect.any(String));
        if (item.pubDate) {
            expect(item.pubDate).toEqual(expect.any(String));
            checkDate(item.pubDate);
        }

        // guid must be unique
        expect(guids).not.toContain(item.guid);
        guids.push(item.guid);
    }
}

describe('routes', () => {
    for (const route in routes) {
        it.concurrent(
            route,
            {
                timeout: 60000,
            },
            async () => {
                const response = await requestRoute(routes[route]);
                expect(response.status).toBe(200);
                await checkRSS(response);
            }
        );
    }
});
