import { describe, expect, it, vi } from 'vitest';

import { journalFeed } from '@/utils/journal-feed';
import ofetch from '@/utils/ofetch';

vi.mock('@/utils/ofetch', () => ({ default: vi.fn() }));

const fetchMock = vi.mocked(ofetch);
const link = 'https://example.org/issues/current';
const feedUrl = 'https://example.org/rss';
const feed = (entries: string) => `<rss><channel><title>Press: Journal: Table of Contents</title>${entries}</channel></rss>`;
const entry = (path: string, metadata = '') => `<item><title>Markets</title><link>${path}</link>${metadata}</item>`;

describe('journalFeed', () => {
    it('deduplicates article links and checks the DOI and title before using author data', async () => {
        const path = '/doi/abs/10.1234/a';
        fetchMock
            .mockResolvedValueOnce(
                feed(
                    entry(path + '?source=rss') +
                        entry(path + '#article', '<dc:identifier>doi:10.1234/A</dc:identifier><dc:date>2026-02-03T00:00:00Z</dc:date>') +
                        entry('/article/b', '<prism:doi>10.1234/b</prism:doi>') +
                        entry('/article/c')
                )
            )
            .mockResolvedValueOnce({
                message: {
                    items: [
                        { DOI: '10.1234/b', title: ['Other title'], author: [{ name: 'Unrelated' }] },
                        { DOI: '10.1234/A', title: ['Markets'], author: [{ given: 'Lin', family: 'de Vries' }, { name: 'Research Group' }, {}], abstract: '<jats:title>Abstract</jats:title><jats:p>Supply &amp; demand</jats:p>' },
                    ],
                },
            });
        const result = await journalFeed(feedUrl, link, 'Press: ');
        expect(result.title).toBe('Journal');
        expect(result.item).toHaveLength(3);
        const [a, b, c] = result.item;
        expect(a).toMatchObject({ link: 'https://example.org/doi/abs/10.1234/a', doi: '10.1234/a', author: [{ name: 'de Vries, Lin' }, { name: 'Research Group' }], description: 'Supply &amp; demand' });
        expect(a.pubDate?.toString()).toBe('2026-02-03T00:00:00Z');
        expect(b.author).toBeUndefined();
        expect(c.doi).toBeUndefined();
        expect(fetchMock).toHaveBeenLastCalledWith('https://api.crossref.org/works', expect.objectContaining({ query: expect.objectContaining({ filter: 'doi:10.1234/a,doi:10.1234/b', rows: 2 }) }));
    });

    it('preserves the publisher abstract and ignores affiliations when metadata is unavailable', async () => {
        fetchMock
            .mockResolvedValueOnce(feed(entry('/doi/10.1234/d', '<dc:creator>Researcher and address</dc:creator><description><![CDATA[<p>Abstract</p><p>Public data.</p>]]></description>')))
            .mockRejectedValueOnce(new Error('unavailable'));
        const { item } = await journalFeed(feedUrl, link);
        expect(item[0].author).toBeUndefined();
        expect(item[0].description).toBe('Public data.');
    });

    it('uses an approved title variant for the byline only and rejects clipped abstracts', async () => {
        fetchMock.mockResolvedValueOnce(feed(entry('/doi/10.1234/e') + entry('/doi/10.1234/f') + entry('/doi/10.1234/g') + entry('/doi/10.1234/h'))).mockResolvedValueOnce({
            message: {
                items: [
                    { DOI: '10.1234/e', title: ['Markets (2026)'], author: [{ given: 'Jo', family: 'Doe' }], abstract: 'Different abstract' },
                    { DOI: '10.1234/f', title: ['Markets'], abstract: 'Clipped...' },
                    { DOI: '10.1234/g', title: ['Markets'] },
                    { DOI: '10.1234/h', title: ['Markets (2026)'] },
                ],
            },
        });
        const { item } = await journalFeed(feedUrl, link, undefined, (_, title, registered) => registered === title + '2026');
        expect(item[0].author).toEqual([{ name: 'Jo Doe' }]);
        expect(item[3].author).toBeUndefined();
        expect(item.every((row) => !row.description)).toBe(true);
    });

    it('rejects non-feeds, off-site links and conflicting identifiers', async () => {
        fetchMock.mockResolvedValueOnce('<html/>').mockResolvedValueOnce(feed(entry('') + entry('https://elsewhere.example/a') + entry('/doi/10.1234/one', '<dc:identifier>10.1234/two</dc:identifier>')));
        await expect(journalFeed(feedUrl, link)).rejects.toThrow('journal feed');
        await expect(journalFeed(feedUrl, link)).rejects.toThrow('no valid articles');
    });
});
