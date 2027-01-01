import { load } from 'cheerio';
import { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';
import { describe, expect, it, vi } from 'vitest';

import { config } from '@/config';
import template from '@/middleware/template';

const createCtx = (query: Record<string, string | undefined>, data: any, extra: { json?: { ok: boolean }; apiData?: { ok: boolean }; redirect?: string } = {}) => {
    const url = new URL('http://localhost/rss');
    for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
            url.searchParams.set(key, value);
        }
    }
    const ctx = new Context(new Request(url), { env: {}, path: url.pathname });
    ctx.set('data', data);
    for (const [key, value] of Object.entries(extra)) {
        ctx.set(key, value);
    }

    const mocks = {
        json: vi.fn((payload) => payload),
        html: vi.fn((payload) => payload),
        render: vi.fn((payload) => payload),
        body: vi.fn((payload) => payload),
        redirect: vi.fn((redirectUrl: string, status: number) => ({ url: redirectUrl, status })),
        header: vi.fn(),
    };
    for (const [key, value] of Object.entries(mocks)) {
        Object.defineProperty(ctx, key, { value });
    }
    return ctx as typeof ctx & typeof mocks;
};

describe('template middleware', () => {
    it('returns debug json when requested', async () => {
        const originalDebug = config.debugInfo;
        config.debugInfo = 'true';

        const ctx = createCtx({ format: 'debug.json' }, { item: [] }, { json: { ok: true } });
        const result = await template(ctx, async () => {});

        expect(result).toEqual({ ok: true });
        expect(ctx.json).toHaveBeenCalled();

        config.debugInfo = originalDebug;
    });

    it('returns api data without rendering', async () => {
        const ctx = createCtx({}, null, { apiData: { ok: true } });
        const result = await template(ctx, async () => {});

        expect(result).toEqual({ ok: true });
        expect(ctx.json).toHaveBeenCalledWith({ ok: true });
    });

    it('renders debug html snippet when requested', async () => {
        const originalDebug = config.debugInfo;
        config.debugInfo = 'true';

        const ctx = createCtx({ format: '0.debug.html' }, { item: [{ description: 'Hello' }] });
        const result = await template(ctx, async () => {});

        expect(result).toBe('Hello');
        expect(ctx.html).toHaveBeenCalled();
        expect(ctx.header).toHaveBeenCalledWith('Content-Security-Policy', expect.stringContaining('sandbox'));

        config.debugInfo = originalDebug;
    });

    it.each([
        ['false', 'debug.json', {}],
        ['false', '0.debug.html', {}],
        ['secret', 'debug.json', {}],
        ['secret', '0.debug.html', {}],
        ['secret', 'debug.json', { debug: 'wrong' }],
        ['secret', '0.debug.html', { debug: 'wrong' }],
    ])('ignores debug formats when debugInfo=%s (format=%s, query %o)', async (debugInfo, format, query: Record<string, string>) => {
        const originalDebug = config.debugInfo;
        config.debugInfo = debugInfo;

        const ctx = createCtx({ format, ...query }, { item: [{ description: 'Hello' }] }, { json: { ok: true } });
        await template(ctx, async () => {});

        expect(ctx.json).not.toHaveBeenCalled();
        expect(ctx.html).not.toHaveBeenCalled();

        config.debugInfo = originalDebug;
    });

    it('allows debug formats with the debug secret', async () => {
        const originalDebug = config.debugInfo;
        config.debugInfo = 'secret';

        const ctx = createCtx({ format: '0.debug.html', debug: 'secret' }, { item: [{ description: 'Hello' }] });
        expect(await template(ctx, async () => {})).toBe('Hello');

        config.debugInfo = originalDebug;
    });

    it('trims long titles and normalizes authors', async () => {
        const originalLimit = config.titleLengthLimit;
        config.titleLengthLimit = 3;

        const data = {
            title: 'Feed',
            item: [
                {
                    title: 'ABCDE',
                    author: [{ name: ' Alice ' }, { name: 'Bob ' }],
                    itunes_duration: '65',
                },
            ],
        };
        const ctx = createCtx({ format: 'rss' }, data);
        await template(ctx, async () => {});

        expect(data.item[0].title).toBe('ABC...');
        expect(data.item[0].author).toEqual([{ name: 'Alice' }, { name: 'Bob' }]);
        expect(data.item[0].itunes_duration).toBe(65);

        config.titleLengthLimit = originalLimit;
    });

    it.each([
        { names: ['Xibo Wan', 'Yau-Huo (Jimmy) Shr', 'Wendong Zhang'], doi: undefined },
        { names: ['Xibo Wan', 'Shr, Yau-Huo (Jimmy)', 'Wendong Zhang'], doi: '10.1016/j.jeem.2026.103464' },
    ])('renders one RSS creator per author and only the supplied DOI ($doi)', async ({ names, doi }) => {
        const item = { title: 'Article', author: names.map((name) => ({ name })), doi };
        const ctx = createCtx({ format: 'rss' }, { title: 'JEEM', item: [item] });
        await template(ctx, async () => {});

        const $ = load(renderToString(ctx.render.mock.calls[0][0]), { xml: true });
        const creators = $(String.raw`item > dc\:creator`)
            .toArray()
            .map((node) => $(node).text());
        expect(creators).toEqual(names);
        const identifiers = $(String.raw`item > dc\:identifier`)
            .toArray()
            .map((node) => $(node).text());
        expect(identifiers).toEqual(doi ? [doi] : []);
    });

    it('still flattens authors for Atom', async () => {
        const data = { item: [{ title: 'Article', author: [{ name: ' Alice ' }, { name: 'Bob ' }] }] };
        const ctx = createCtx({ format: 'atom' }, data);
        await template(ctx, async () => {});
        expect(data.item[0].author).toBe('Alice, Bob');
    });

    it('removes control characters from every field', async () => {
        const pubDate = Temporal.Instant.fromEpochMilliseconds(0);
        const data = {
            title: 'Feed\u{0008}',
            description: 'About\u{0008}',
            link: 'https://example.com/\u{0008}',
            item: [
                {
                    title: 'Tab\tbed\u{0008} title',
                    description: 'Body\u{0008}\u{FFFE}',
                    link: 'https://example.com/item\u{0008}',
                    author: 'Author\u{0008}',
                    category: ['Tag\u{0008}'],
                    guid: 'id\u{0008}',
                    pubDate,
                    content: { text: 'Text\u{0008}' },
                    media: { content: { url: 'https://example.com/media\u{0008}' } },
                    attachments: [{ url: 'https://example.com/file\u{0008}', mime_type: 'audio/mpeg' }],
                },
            ],
        };
        const ctx = createCtx({ format: 'rss' }, data);
        await template(ctx, async () => {});

        expect(data).toEqual({
            title: 'Feed',
            description: 'About',
            link: 'https://example.com/',
            item: [
                {
                    title: 'Tab bed title',
                    description: 'Body',
                    link: 'https://example.com/item',
                    author: 'Author',
                    category: ['Tag'],
                    guid: 'id',
                    pubDate,
                    content: { text: 'Text' },
                    media: { content: { url: 'https://example.com/media' } },
                    attachments: [{ url: 'https://example.com/file', mime_type: 'audio/mpeg' }],
                },
            ],
        });
    });

    it.each([
        ['', undefined],
        [null, undefined],
        [undefined, undefined],
        [0, undefined],
        [Temporal.Instant.from('2019-01-01T00:00:00Z'), '2019-01-01T00:00:00.000Z'],
        [1_546_300_800_000, '2019-01-01T00:00:00.000Z'],
        ['2019-01-01T00:00:00.000Z', '2019-01-01T00:00:00.000Z'],
        ['Tue, 01 Jan 2019 00:00:00 GMT', '2019-01-01T00:00:00.000Z'],
        ['Tue, 01 Jan 2019 08:00:00 UTC+8', '2019-01-01T00:00:00.000Z'],
        // no zone in the string, so it is read as UTC
        ['Tue, 01 Jan 2019 00:00:00', '2019-01-01T00:00:00.000Z'],
        ['something invalid', undefined],
    ])('converts the date %s to ISO 8601 for non-rss formats', async (date, expected) => {
        const data = { title: 'Test', item: [{ title: 'Item', pubDate: date, updated: date }] };
        await template(createCtx({ format: 'atom' }, data), async () => {});

        expect(data.item[0].pubDate).toBe(expected);
        expect(data.item[0].updated).toBe(expected);
    });

    it('clears invalid dates for non-rss formats', async () => {
        const data = {
            title: 'Test',
            item: [
                {
                    title: 'Item',
                    pubDate: 'invalid-date',
                    updated: 'invalid-updated',
                },
            ],
        };
        const ctx = createCtx({ format: 'json' }, data);
        await template(ctx, async () => {});

        expect(data.item[0].pubDate).toBeUndefined();
        expect(data.item[0].updated).toBeUndefined();
    });

    it('returns redirect response when redirect is set', async () => {
        const ctx = createCtx({}, { item: [] }, { redirect: 'https://example.com' });
        const result = await template(ctx, async () => {});

        expect(result).toEqual({ url: 'https://example.com', status: 301 });
        expect(ctx.redirect).toHaveBeenCalledWith('https://example.com', 301);
    });

    it('renders rss3 output', async () => {
        const data = {
            title: 'Test',
            item: [
                {
                    title: 'Item',
                    link: 'https://example.com/item',
                },
            ],
        };
        const ctx = createCtx({ format: 'rss3' }, data);
        const result = await template(ctx, async () => {});

        expect(ctx.json).toHaveBeenCalled();
        expect(result).toHaveProperty('data');
    });

    it('renders atom output', async () => {
        const data = {
            title: 'Test',
            item: [
                {
                    title: 'Item',
                    link: 'https://example.com/item',
                },
            ],
        };
        const ctx = createCtx({ format: 'atom' }, data);
        await template(ctx, async () => {});

        expect(ctx.render).toHaveBeenCalled();
    });
});
