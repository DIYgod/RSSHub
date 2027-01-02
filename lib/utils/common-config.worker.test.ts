import { afterEach, expect, it, vi } from 'vitest';

import buildData from './common-config';
import { parseDate } from './time';

afterEach(() => vi.unstubAllGlobals());

it('extracts a list in workerd with page/item callbacks and dates', async () => {
    const fetchMock = vi.fn(() =>
        Promise.resolve(
            new Response(
                '<div class="channel_tab"><div class="noline"><a>部门文件</a></div></div><div class="news_box"><div class="list"><ul><li><h4><a href="/policy">政策</a><span class="date">2025-01-01</span></h4></li></ul></div></div>',
                { headers: { 'content-type': 'text/html' } }
            )
        )
    );
    vi.stubGlobal('fetch', fetchMock);
    const data = await buildData({
        url: 'https://example.test/',
        title: ($) => `${$('.channel_tab > .noline > a').text()} - 政府文件库`,
        item: {
            item: '.news_box > .list > ul > li',
            title: ($) => $('h4 > a').text(),
            link: ($) => $('h4 > a').attr('href'),
            pubDate: ($) => parseDate($('h4 > .date').text(), 0),
        },
    });
    expect(data.title).toBe('部门文件 - 政府文件库');
    expect(data.item).toEqual([{ title: '政策', link: '/policy', pubDate: Temporal.Instant.from('2025-01-01T00:00:00Z'), description: undefined, guid: undefined }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('treats JavaScript-looking text and percent signs as literal data in workerd', async () => {
    vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response('<li><a>100% growth %remaining%</a></li>', { headers: { 'content-type': 'text/html' } })))
    );
    const title = `$('a').text(); globalThis.shouldNotRun = true`;
    const result = await buildData({ url: 'https://example.test/', title, item: { item: 'li', title: ($) => $('a').text() } });
    expect(result.title).toBe(title);
    expect(result.item[0].title).toBe('100% growth %remaining%');
    expect(Reflect.has(globalThis, 'shouldNotRun')).toBe(false);
});
