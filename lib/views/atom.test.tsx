import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import { describe, expect, it } from 'vitest';

import Atom from '@/views/atom';

describe('Atom view', () => {
    it('renders optional fields and media extensions', () => {
        const html = renderToString(
            <Atom
                data={{
                    title: 'Atom Feed',
                    link: 'https://example.com',
                    description: 'Atom Description',
                    language: 'zh',
                    lastBuildDate: '2024-01-01T00:00:00Z',
                    icon: 'https://example.com/icon.png',
                    logo: 'https://example.com/logo.png',
                    item: [
                        {
                            title: 'Item One',
                            link: 'https://example.com/one',
                            description: 'Entry One',
                            pubDate: '2024-01-01T00:00:00Z',
                            updated: '2024-01-02T00:00:00Z',
                            summary: 'Entry One',
                            author: 'Author One',
                            category: 'News',
                            media: {
                                content: {
                                    url: 'https://example.com/video.mp4',
                                },
                                thumbnail: {
                                    url: 'https://example.com/thumbnail.jpg',
                                },
                            },
                            upvotes: 12,
                            downvotes: 1,
                            comments: 3,
                        },
                        {
                            title: 'Item Two',
                            link: 'https://example.com/two',
                            description: 'Entry Two',
                            author: [{ name: 'Smith, Sam (S.)' }, { name: 'R&D Group' }],
                            category: ['Tech', 'AI'],
                            guid: 'guid-2',
                        },
                    ],
                }}
            />
        );

        expect(html).toContain('<icon>https://example.com/icon.png</icon>');
        expect(html).toContain('<logo>https://example.com/logo.png</logo>');
        expect(html).toContain('xmlns:media="http://search.yahoo.com/mrss/"');
        expect(html).toContain('<media:content url="https://example.com/video.mp4">');
        expect(html).toContain('<media:thumbnail url="https://example.com/thumbnail.jpg">');
        expect(html).toContain('<author><name>Author One</name></author>');
        expect(html).toContain('<author><name>Smith, Sam (S.)</name></author><author><name>R&amp;D Group</name></author>');
        expect(html).toContain('term="News"');
        expect(html).toContain('term="Tech"');
        expect(html).toContain('rsshub:upvotes');
        expect(html).toContain('rsshub:downvotes');
        expect(html).toContain('rsshub:comments');
    });

    it('renders multiple enclosure links with known sizes and deduplicates the legacy enclosure', () => {
        const html = renderToString(
            <Atom
                data={{
                    title: 'Attachments',
                    item: [
                        {
                            title: 'Episode',
                            link: 'https://example.com/episode',
                            enclosure_url: 'https://example.com/audio.mp3',
                            enclosure_type: 'audio/mpeg',
                            attachments: [
                                { url: 'https://example.com/audio.mp3', mime_type: 'audio/mpeg', size_in_bytes: 123, title: 'Audio & notes' },
                                { url: 'https://example.com/cover.png', mime_type: 'image/png' },
                            ],
                        },
                    ],
                }}
            />
        );
        expect(html.match(/rel="enclosure"/g)).toHaveLength(2);
        expect(html).toContain('href="https://example.com/audio.mp3" type="audio/mpeg" length="123" title="Audio &amp; notes"');
        expect(html).toContain('href="https://example.com/cover.png" type="image/png"');
    });

    it('skips HTML attachments in enclosure links', () => {
        const html = renderToString(
            <Atom
                data={{
                    title: 'Attachments',
                    item: [
                        {
                            title: 'Episode',
                            link: 'https://example.com/episode',
                            attachments: [
                                { url: 'https://example.com/player.html', mime_type: 'text/html' },
                                { url: 'https://example.com/audio.mp3', mime_type: 'audio/mpeg' },
                            ],
                        },
                    ],
                }}
            />
        );
        expect(html.match(/rel="enclosure"/g)).toHaveLength(1);
        expect(html).toContain('href="https://example.com/audio.mp3" type="audio/mpeg"');
        expect(html).not.toContain('player.html');
    });

    it('renders item links and ignores items without them', () => {
        const html = renderToString(
            <Atom
                data={{
                    title: 'Item links',
                    item: [
                        {
                            title: 'Item with replies feed',
                            link: 'https://example.com/thread/1',
                            links: [
                                {
                                    url: 'https://example.com/thread/1?format=atom',
                                    rel: 'replies',
                                    type: 'application/atom+xml',
                                },
                            ],
                        },
                        {
                            title: 'Item without links',
                            link: 'https://example.com/thread/2',
                        },
                    ],
                }}
            />
        );

        expect(html.match(/rel="replies"/g)).toHaveLength(1);
        expect(html).toContain('href="https://example.com/thread/1?format=atom" type="application/atom+xml"');
    });

    it('does not let hono hoist feed titles and links as document metadata', () => {
        const html = String(
            <probe>
                {raw('</head>')}
                <Atom data={{ title: 'Feed', item: [{ title: 'Item', link: 'https://example.com/item' }] }} />
            </probe>
        );

        expect(html).toMatch(/^<probe><\/head><feed/);
    });

    it('renders only primitive media values as attributes', () => {
        const html = renderToString(
            <Atom
                data={{
                    title: 'Feed',
                    item: [
                        {
                            title: 'Item',
                            link: 'https://example.com/item',
                            media: {
                                content: {
                                    url: 'https://example.com/a.jpg',
                                    width: 250,
                                    children: 'child',
                                    // oxlint-disable-next-line eslint-js/no-restricted-syntax - test
                                    dangerouslySetInnerHTML: { __html: '<injected/>' },
                                } as any,
                            },
                        },
                    ],
                }}
            />
        );

        expect(html).toContain('<media:content url="https://example.com/a.jpg" width="250"></media:content>');
        expect(html).not.toContain('<injected/>');
        expect(html).not.toContain('child');
    });
});
