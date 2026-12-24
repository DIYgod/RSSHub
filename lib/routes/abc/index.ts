import { load } from 'cheerio';
import pMap from 'p-map';

import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

export const route: Route = {
    path: '/:category{.+}?',
    example: '/abc/wa',
    radar: [
        {
            source: ['abc.net.au/:category*'],
            target: '/:category',
        },
    ],
    parameters: {
        category: 'Category, can be found in the URL, can also be filled in with the `documentId` in the source code of the page, `news/justin` as **Just In** by default',
    },
    name: 'Channel & Topic',
    categories: ['traditional-media'],
    description: `::: tip
All Topics in [Topic Library](https://abc.net.au/news/topics) are supported, you can fill in the field after \`topic\` in its URL, or fill in the \`documentId\`.

For example, the URL for [Computer Science](https://www.abc.net.au/news/topic/computer-science) is \`https://www.abc.net.au/news/topic/computer-science\`, the \`category\` is \`news/topic/computer-science\`, and the \`documentId\` of the Topic is \`2302\`, so the route is [/abc/news/topic/computer-science](https://rsshub.app/abc/news/topic/computer-science) and [/abc/2302](https://rsshub.app/abc/2302).

Chinese news is available at \`/abc/news/chinese\`. Chinese topics can also use their \`documentId\`, as described above.

The supported channels are all listed in the table below. For other channels, please find the \`documentId\` in the source code of the channel page and fill it in as above.
:::`,
    maintainers: ['nczitzk', 'pseudoyu'],
    handler,
};

async function handler(ctx) {
    const { category = 'news/justin' } = ctx.req.param();
    const limit = getRouteLimit(ctx, 30);

    const rootUrl = 'https://www.abc.net.au';
    const apiUrl = new URL('news-web/api/loader/channelrefetch', rootUrl).href;

    let currentUrl: string;
    let documentId;

    if (Number.isNaN(Number(category))) {
        currentUrl = `${rootUrl}/${category}`;
    } else {
        documentId = category;
        const feedUrl = new URL(`news/feed/${documentId}/rss.xml`, rootUrl).href;

        const feedResponse = await ofetch(feedUrl, { responseType: 'text' });
        currentUrl = feedResponse.match(/<link>([\w./:?-]+)<\/link>/)![1];
    }

    const currentResponse = await ofetch(currentUrl);

    const $ = load(currentResponse);

    // The paginated list holds the latest articles, the other collections on a page are curated
    const collections = $('div[data-uri*="collection/"]');
    documentId ??= (collections.filter('[data-component="PaginationList"]').attr('data-uri') ?? collections.attr('data-uri'))!.split(/\//).pop();

    const response = await ofetch(apiUrl, {
        query: {
            name: 'PaginationArticles',
            documentId,
            size: limit,
        },
    });

    let items: DataItem[] = response.collection.slice(0, limit).map((i) => {
        const item: DataItem = {
            title: i.title.children ?? i.title,
            link: i.link.startsWith('https://') ? i.link : new URL(i.link, rootUrl).href,
            description: renderDescription({
                image: i.image
                    ? {
                          src: i.image.imgSrc.split(/\?/, 1)[0],
                          alt: i.image.alt,
                      }
                    : undefined,
            }),
            guid: `abc-${i.id}`,
            pubDate: parseDate(i.dates.firstPublished),
            updated: i.dates.lastUpdated ? parseDate(i.dates.lastUpdated) : undefined,
        };

        if (i.mediaIndicator) {
            item.enclosure_type = 'audio/mpeg';
            item.itunes_item_image = i.image?.imgSrc.split(/\?/, 1)[0];
            item.itunes_duration = i.mediaIndicator.duration;
        }

        return item;
    });

    items = await pMap(
        items,
        (item) =>
            cache.tryGet(item.link!, async () => {
                try {
                    const detailResponse = await ofetch(item.link!);

                    const content = load(detailResponse);

                    content('aside, header, [data-print="inline-media"], [data-component="EmbedBlock"]').remove();

                    content('#body *, div[data-component="FeatureMedia"]')
                        .children()
                        .each((_, el) => {
                            const element = content(el);
                            if (element.prop('tagName')!.toLowerCase() === 'figure') {
                                element.replaceWith(
                                    renderDescription({
                                        image: {
                                            src: element.find('img').prop('src')!.split(/\?/, 1)[0],
                                            alt: element.find('figcaption').text().trim(),
                                        },
                                    })
                                );
                            } else {
                                element.removeAttr('id class role data-component data-uri');
                            }
                        });

                    item.title = content('meta[property="og:title"]').prop('content');
                    item.description = '';

                    const enclosurePattern = String.raw`"(?:MIME|content)?Type":"(\w+/\w+)".*?"(?:fileS|s)?ize":(\d+),.*?"url":"([\w.:/?-]+)"`;

                    const enclosureMatches = detailResponse.match(new RegExp(enclosurePattern, 'g'));

                    if (enclosureMatches) {
                        const enclosureMatch = enclosureMatches
                            .map((e) => e.match(new RegExp(enclosurePattern)))
                            .toSorted((a, b) => Number(a[2]) - Number(b[2]))
                            .pop();

                        item.enclosure_url = enclosureMatch[3];
                        item.enclosure_length = enclosureMatch[2];
                        item.enclosure_type = enclosureMatch[1];

                        item.description = renderDescription({
                            enclosure: {
                                src: item.enclosure_url,
                                type: item.enclosure_type,
                            },
                        });
                    }

                    item.description =
                        renderDescription({
                            description:
                                (content('div[data-component="FeatureMedia"]').html() || '') + (content('#body div[data-component="LayoutContainer"] div').first().html() || content('[class*="ArticleRender_article"]').html() || ''),
                        }) + item.description;

                    item.category = content('meta[property="article:tag"]')
                        .toArray()
                        .flatMap((c) =>
                            content(c)
                                .prop('content')
                                .split(/，/)
                                .map((c) => c.trim())
                        );
                    item.guid = `abc-${content('meta[name="ContentId"]').prop('content')}`;
                    item.pubDate = parseDate(content('meta[property="article:published_time"]').prop('content'));
                    item.updated = parseDate(content('meta[property="article:modified_time"]').prop('content'));

                    const ldJson = JSON.parse(content('script[type="application/ld+json"]').text());
                    item.author = ldJson['@graph']
                        .find((node) => node.author)
                        ?.author.map((author) => author.name)
                        .join('/');
                } catch {
                    //
                }

                return item;
            }),
        { concurrency: 3 }
    );

    const icon = new URL($('link[rel="apple-touch-icon"]').prop('href') || '', rootUrl).href;

    return {
        item: items,
        title: $('title').text(),
        link: currentUrl,
        description: $('meta[property="og:description"]').prop('content'),
        language: $('html').prop('lang') as Language,
        image: $('meta[property="og:image"]').prop('content').split('?', 1)[0],
        icon,
        logo: icon,
        subtitle: $('meta[property="og:title"]').prop('content'),
        author: $('meta[name="generator"]').prop('content'),
        allowEmpty: true,
    };
}
