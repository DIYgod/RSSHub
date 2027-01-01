// Checks from the outside that the build output guards and proxies its requests on the runtime that runs this file:
//   node scripts/docker/check-runtime.mjs
//   bun scripts/docker/check-runtime.mjs
//   docker run --rm -i <image> node --input-type=module - < scripts/docker/check-runtime.mjs
//   docker run --rm -i <image on Bun> bun - < scripts/docker/check-runtime.mjs
// It starts dist/index.mjs with the same runtime and needs no network. Bun has a stand-in for undici that ignores proxies
// and the check of private addresses without an error, so a build that loads it would look healthy.
/* eslint-disable no-console */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const listen = async (handler) => {
    const server = http.createServer(handler);
    await new Promise((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
    });
    return { server, port: server.address().port };
};

const requests = [];
const articleText = 'This sentence is only on the page of the article. '.repeat(20);

// Another origin than the upstream, which must not receive its credentials
const other = await listen((req, res) => {
    requests.push({ to: 'other', url: req.url, key: req.headers['user-api-key'] });
    res.setHeader('content-type', 'application/rss+xml');
    res.end('<rss version="2.0"><channel><title>Redirected</title><link>http://example.com/</link><item><title>One</title><link>http://example.com/1</link></item></channel></rss>');
});

const upstream = await listen((req, res) => {
    requests.push({ to: 'upstream', url: req.url, key: req.headers['user-api-key'] });
    if (req.url.startsWith('/redirect/')) {
        res.writeHead(302, { location: `http://localhost:${other.port}/posts.rss` }).end();
    } else if (req.url.endsWith('/posts.rss')) {
        if (req.url.startsWith('/long-headers/')) {
            res.setHeader('x-long', 'x'.repeat(24 * 1024));
        }
        const links = [`http://127.0.0.1:${upstream.port}/private-address`, `http://localhost:${upstream.port}/private-name`];
        res.setHeader('content-type', 'application/rss+xml');
        res.end(`<rss version="2.0"><channel><title>Links</title><link>http://example.com/</link>${links.map((link) => `<item><title>${link}</title><link>${link}</link></item>`).join('')}</channel></rss>`);
    } else {
        res.setHeader('content-type', 'text/html');
        res.end(`<html><body><article><h1>Private</h1><p>${articleText}</p><p>${articleText}</p></article></body></html>`);
    }
});
// The remote browser. It is enough to see that it is asked for a connection.
upstream.server.on('upgrade', (req, socket) => {
    requests.push({ to: 'browser', url: req.url });
    socket.destroy();
});

const proxy = await listen((req, res) => {
    requests.push({ to: 'proxy', url: new URL(req.url, `http://${req.headers.host}`).href });
    const target = { name: `localhost:${upstream.port}`, address: '10.0.0.1' }[req.url.match(/\/redirect-to-(name|address)\//)?.[1]];
    if (target) {
        res.writeHead(302, { location: `http://${target}/posts.rss` }).end();
        return;
    }
    res.setHeader('content-type', 'application/rss+xml');
    res.end('<rss version="2.0"><channel><title>Proxied</title><link>http://example.com/</link><item><title>One</title><link>http://example.com/1</link><content:encoded>One</content:encoded></item></channel></rss>');
});

// Requests of node:http arrive through a tunnel, and are answered like the others
proxy.server.on('connect', (req, socket) => {
    requests.push({ to: 'proxy', url: req.url });
    socket.write('HTTP/1.1 200 OK\r\n\r\n');
    proxy.server.emit('connection', socket);
});

const start = async (port, env) => {
    const child = spawn(process.execPath, ['--max-http-header-size=32768', 'dist/index.mjs'], {
        env: { PATH: process.env.PATH, NODE_ENV: 'production', LISTEN_INADDR_ANY: '0', REQUEST_RETRY: '0', CACHE_TYPE: 'memory', PORT: String(port), ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (chunk) => {
            output += chunk;
        });
    }
    const deadline = performance.now() + 60000;
    while (performance.now() < deadline && child.exitCode === null) {
        try {
            // oxlint-disable-next-line no-await-in-loop
            const response = await fetch(`http://127.0.0.1:${port}/healthz?key=${env.ACCESS_KEY ?? ''}`);
            if (response.ok) {
                return child;
            }
        } catch {
            // not listening yet
        }
        // oxlint-disable-next-line no-await-in-loop
        await new Promise((resolve) => {
            setTimeout(resolve, 200);
        });
    }
    child.kill();
    throw new Error(`dist/index.mjs did not start:\n${output}`);
};

const failures = [];
const check = (name, passed, detail) => {
    console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}`);
    if (passed) {
        return;
    }
    failures.push(name);
    console.log(`     ${JSON.stringify(detail)}`);
};
const get = async (port, path) => {
    requests.length = 0;
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: response.status, body: await response.text(), requests: [...requests] };
};
const getAll = async (port, paths) => {
    const results = [];
    for (const path of paths) {
        // oxlint-disable-next-line no-await-in-loop
        results.push(await get(port, path));
    }
    return results;
};
// Refused for its address, and nothing but the public 192.0.2.1 was requested, which only the proxy answers for
const isRefused = ({ status, body, requests }) => status >= 500 && body.includes('non-public address') && requests.every(({ to, url }) => to === 'proxy' && url.includes('192.0.2.1'));

// Bun downloads a missing package from npm and runs it, but only for files with no node_modules above them, as private routes can
// be. Without network this passes in any case.
const isMissingPackageLoaded = async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'check-runtime-'));
    const file = path.join(folder, 'route.mjs');
    fs.writeFileSync(file, "import 'is-odd';");
    try {
        await import(pathToFileURL(file).href);
        return true;
    } catch {
        return false;
    } finally {
        fs.rmSync(folder, { recursive: true });
    }
};

console.log(process.versions.bun ? `Bun ${process.versions.bun}` : `Node.js ${process.version}`);
const children = [];
try {
    const directPort = 21200;
    children.push(
        await start(directPort, {
            DISCOURSE_CONFIG_plain: JSON.stringify({ link: `http://127.0.0.1:${upstream.port}`, key: 'secret' }),
            DISCOURSE_CONFIG_long: JSON.stringify({ link: `http://127.0.0.1:${upstream.port}/long-headers` }),
            DISCOURSE_CONFIG_redirect: JSON.stringify({ link: `http://127.0.0.1:${upstream.port}/redirect`, key: 'secret' }),
        })
    );

    const isDownloaded = await isMissingPackageLoaded();
    check('a package that is missing is not downloaded', !isDownloaded, isDownloaded);

    const welcome = await get(directPort, '/');
    check('the welcome page is shown', welcome.status === 200 && welcome.body.includes('Welcome to RSSHub'), welcome);

    const test = await get(directPort, '/test/1');
    check('a route without requests gives a feed', test.status === 200 && test.body.includes('<rss') && test.body.includes('<item>'), test);

    const plain = await get(directPort, '/discourse/plain/posts');
    check('a feed is read and the credential reaches its own origin', plain.status === 200 && plain.body.includes('private-address') && plain.requests[0]?.key === 'secret', plain);

    const fulltext = await get(directPort, '/discourse/plain/posts?mode=fulltext');
    check('pages at private addresses are not requested, by address or by name', fulltext.status === 200 && fulltext.requests.every(({ url }) => !url.startsWith('/private')), fulltext);

    const long = await get(directPort, '/discourse/long/posts');
    check('an answer with 24 KiB of headers is read', long.status === 200 && long.body.includes('private-address'), long);

    const redirect = await get(directPort, '/discourse/redirect/posts');
    const landed = redirect.requests.find(({ to }) => to === 'other');
    check('a credential header is dropped when a redirect leaves the origin', redirect.status === 200 && landed !== undefined && landed.key === undefined, redirect);

    // The same request without the guard: otherwise a full text mode that does not work at all would look like a refusal
    const unguardedPort = 21202;
    children.push(await start(unguardedPort, { ALLOW_USER_SUPPLY_UNSAFE_DOMAIN: 'true', DISCOURSE_CONFIG_plain: JSON.stringify({ link: `http://127.0.0.1:${upstream.port}` }) }));
    const unguarded = await get(unguardedPort, '/discourse/plain/posts?mode=fulltext');
    check(
        'the same pages are requested and read once private addresses are allowed',
        unguarded.status === 200 && unguarded.requests.filter(({ url }) => url.startsWith('/private')).length === 2 && unguarded.body.includes(articleText.slice(0, 40)),
        unguarded
    );

    // Any domain, but no private address, also with both settings. The WordPress route asks with fetch first and then with node:http.
    const privateFeeds = [`http://127.0.0.1:${upstream.port}`, `http://localhost:${upstream.port}`].flatMap((origin) => [`/rss/${encodeURIComponent(`${origin}/posts.rss`)}`, `/wordpress/${encodeURIComponent(origin)}`]);
    const publicPort = 21204;
    children.push(await start(publicPort, { ALLOW_USER_SUPPLY_PUBLIC_DOMAIN: 'true', ALLOW_USER_SUPPLY_UNSAFE_DOMAIN: 'true', PLAYWRIGHT_WS_ENDPOINT: `ws://127.0.0.1:${upstream.port}/browser` }));
    const allowed = await getAll(unguardedPort, privateFeeds);
    check(
        'any address is requested when any domain is allowed',
        allowed.every(({ requests }, i) => requests.length === (i % 2 ? 2 : 1)),
        allowed
    );
    const refusals = await getAll(publicPort, privateFeeds);
    check(
        'private addresses are refused to every request when only public ones are allowed',
        refusals.every((refusal) => isRefused(refusal)),
        refusals
    );
    const browser = await get(publicPort, '/uestc/auto');
    check(
        'the remote browser may still have a private address',
        browser.requests.some(({ to, url }) => to === 'browser' && url.startsWith('/browser')),
        browser
    );

    const publicProxiedPort = 21205;
    children.push(await start(publicProxiedPort, { ALLOW_USER_SUPPLY_PUBLIC_DOMAIN: 'true', PROXY_URI: `http://127.0.0.1:${proxy.port}` }));
    // 192.0.2.1 is reserved for documentation: public for the check, and nothing is there without the proxy
    const proxiedPublic = await getAll(publicProxiedPort, [`/rss/${encodeURIComponent('http://192.0.2.1/posts.rss')}`, `/wordpress/${encodeURIComponent('http://192.0.2.1')}`]);
    check(
        'the proxy is asked for public addresses',
        proxiedPublic.every(({ status, body, requests }) => status === 200 && body.includes('Proxied') && requests.some(({ url }) => url.includes('192.0.2.1'))),
        proxiedPublic
    );
    const proxiedPrivate = await getAll(publicProxiedPort, [
        ...privateFeeds,
        ...['http://10.0.0.1', 'http://192.0.2.1/redirect-to-name', 'http://192.0.2.1/redirect-to-address'].flatMap((url) => [`/rss/${encodeURIComponent(`${url}/posts.rss`)}`, `/wordpress/${encodeURIComponent(url)}`]),
    ]);
    check(
        'neither the proxy nor a redirect leads to a private address',
        proxiedPrivate.every((refusal) => isRefused(refusal)),
        proxiedPrivate
    );

    const debugPort = 21203;
    children.push(await start(debugPort, { ACCESS_KEY: 'key' }));
    const paths = ['/listed', '/listed', '/first', `/${'x'.repeat(512)}`, ...Array.from({ length: 1200 }, (_, i) => `/later/${i}`)];
    for (const path of paths) {
        // oxlint-disable-next-line no-await-in-loop
        await get(debugPort, `${path}?key=key`);
    }
    const refused = await get(debugPort, '/refused');
    const debugPage = await get(debugPort, '/?key=key');
    const isListed = (path) => new RegExp(String.raw`\d ${path}<br`).test(debugPage.body);
    check(
        'the debug page keeps the paths with the most requests, and leaves out refused, long and rare ones',
        refused.status === 403 && isListed('/listed') && !isListed('/refused') && !debugPage.body.includes('xxxx') && !isListed('/first'),
        debugPage
    );

    const proxiedPort = 21201;
    children.push(
        await start(proxiedPort, {
            PROXY_URI: `http://127.0.0.1:${proxy.port}`,
            DISCOURSE_CONFIG_proxied: JSON.stringify({ link: 'http://rsshub.invalid', key: 'secret' }),
        })
    );
    const proxied = await get(proxiedPort, '/discourse/proxied/posts');
    check('PROXY_URI is used', proxied.status === 200 && proxied.body.includes('Proxied') && proxied.requests.some(({ to, url }) => to === 'proxy' && url === 'http://rsshub.invalid/posts.rss'), proxied);
} finally {
    for (const child of children) {
        child.kill();
    }
    for (const { server } of [upstream, other, proxy]) {
        server.close();
        server.closeAllConnections();
    }
}

if (failures.length) {
    console.error(`${failures.length} checks failed`);
    process.exit(1);
}
process.exit(0);
