// Checks from the outside that the build output guards and proxies its requests on the runtime that runs this file:
//   node scripts/docker/check-runtime.mjs
//   bun scripts/docker/check-runtime.mjs
//   docker run --rm -i <image> node --input-type=module - < scripts/docker/check-runtime.mjs
// It starts dist/index.mjs with the same runtime and needs no network. Bun has a stand-in for undici that ignores proxies
// and the check of private addresses without an error, so a build that loads it would look healthy.
/* eslint-disable no-console */
import { spawn } from 'node:child_process';
import http from 'node:http';
import process from 'node:process';

const listen = async (handler) => {
    const server = http.createServer(handler);
    await new Promise((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
    });
    return { server, port: server.address().port };
};

const requests = [];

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
    } else if (req.url === '/posts.rss') {
        const links = [`http://127.0.0.1:${upstream.port}/private-address`, `http://localhost:${upstream.port}/private-name`];
        res.setHeader('content-type', 'application/rss+xml');
        res.end(`<rss version="2.0"><channel><title>Links</title><link>http://example.com/</link>${links.map((link) => `<item><title>${link}</title><link>${link}</link></item>`).join('')}</channel></rss>`);
    } else {
        res.setHeader('content-type', 'text/html');
        res.end('<html><body><article><h1>Private</h1><p>This page must never be read.</p></article></body></html>');
    }
});

const proxy = await listen((req, res) => {
    requests.push({ to: 'proxy', url: req.url });
    res.setHeader('content-type', 'application/rss+xml');
    res.end('<rss version="2.0"><channel><title>Proxied</title><link>http://example.com/</link><item><title>One</title><link>http://example.com/1</link></item></channel></rss>');
});

const start = async (port, env) => {
    const child = spawn(process.execPath, ['dist/index.mjs'], {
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
            const response = await fetch(`http://127.0.0.1:${port}/healthz`);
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

console.log(process.versions.bun ? `Bun ${process.versions.bun}` : `Node.js ${process.version}`);
const children = [];
try {
    const directPort = 21200;
    children.push(
        await start(directPort, {
            DISCOURSE_CONFIG_plain: JSON.stringify({ link: `http://127.0.0.1:${upstream.port}`, key: 'secret' }),
            DISCOURSE_CONFIG_redirect: JSON.stringify({ link: `http://127.0.0.1:${upstream.port}/redirect`, key: 'secret' }),
        })
    );

    const plain = await get(directPort, '/discourse/plain/posts');
    check('a feed is read and the credential reaches its own origin', plain.status === 200 && plain.body.includes('private-address') && plain.requests[0]?.key === 'secret', plain);

    const fulltext = await get(directPort, '/discourse/plain/posts?mode=fulltext');
    check('pages at private addresses are not requested, by address or by name', fulltext.status === 200 && fulltext.requests.every(({ url }) => !url.startsWith('/private')), fulltext);

    const redirect = await get(directPort, '/discourse/redirect/posts');
    const landed = redirect.requests.find(({ to }) => to === 'other');
    check('a credential header is dropped when a redirect leaves the origin', redirect.status === 200 && landed !== undefined && landed.key === undefined, redirect);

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
