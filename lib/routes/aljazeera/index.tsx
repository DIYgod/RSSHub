import { load } from 'cheerio';
import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

import type { DataItem, Language, Route } from '@/types';
import cache from '@/utils/cache';
import { getSubPath } from '@/utils/common-utils';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';

const languages = {
    arabic: {
        rootUrl: 'https://www.aljazeera.net',
        rssUrl: 'rss',
    },
    english: {
        rootUrl: 'https://www.aljazeera.com',
        rssUrl: 'xml/rss/all.xml',
    },
};

const renderDescription = (image, description) =>
    renderToString(
        <>
            {image ? (
                <figure>
                    <>{raw(image)}</>
                </figure>
            ) : null}
            {description ? <>{raw(description)}</> : null}
        </>
    );

export const route: Route = {
    path: '/:language?/:category{.+}?',
    categories: ['traditional-media'],
    example: '/aljazeera/english/news',
    parameters: {
        language: 'Language, see below, arabic by default, as Arabic',
        category: 'Category, can be found in URL, homepage by default',
    },
    description: `Language

| Arabic | English |
| ------ | ------- |
| arabic | english |

::: tip
If you subscribe to [Al Jazeera English - Economy](https://www.aljazeera.com/economy), whose language is \`english\` and whose path is \`economy\`, you can get the route as [\`/aljazeera/english/economy\`](https://rsshub.app/aljazeera/english/economy)
:::`,
    radar: [
        {
            source: ['www.aljazeera.com/:category', 'www.aljazeera.com/'],
            target: '/english/:category',
        },
        {
            source: ['www.aljazeera.net/:category', 'www.aljazeera.net/'],
            target: '/arabic/:category',
        },
    ],
    name: 'News',
    maintainers: ['nczitzk'],
    handler,
};

export async function handler(ctx) {
    const params = getSubPath(ctx).split('/').filter(Boolean);

    if (!Object.hasOwn(languages, params[0])) {
        params.unshift('arabic');
    }

    const language = params.shift();
    const isRSS = params.length === 1 && params.at(-1) === 'rss' && languages[language].rssUrl;

    const rootUrl = languages[language].rootUrl;
    const currentUrl = `${rootUrl}/${isRSS ? languages[language].rssUrl : params.join('/')}`;

    const response = await ofetch(currentUrl, { responseType: 'text' });
    const $ = load(response, { xmlMode: Boolean(isRSS) });

    // cards with a full address lead to interactive.aljazeera.com, whose pages have no article text
    let items: DataItem[] = isRSS
        ? $('channel > item')
              .toArray()
              .map((item) => ({ title: $(item).find('title').text(), link: $(item).find('link').text() }))
        : $('.u-clickable-card__link[href^="/"], main a[data-aj-attribution]')
              .toArray()
              .map((item) => {
                  const $item = $(item);

                  return {
                      title: $item.text(),
                      link: `${rootUrl}${$item.attr('href')}`,
                  };
              })
              .filter((item, index, all) => index === all.findIndex(({ link }) => link === item.link));

    const limit = getRouteLimit(ctx, 50);
    items = await Promise.all(
        items.slice(0, limit).map((item) =>
            cache.tryGet(item.link!, async () => {
                const detailResponse = await ofetch(item.link!);

                const content = load(detailResponse);

                content('.more-on').parent().remove();
                content('.wysiwyg section:has(a[data-aj-attribution])').remove();
                content('img').removeAttr('srcset');
                let pubDate;

                const datePublished = detailResponse.match(/"datePublished": ?"(.*?)",/);
                if (datePublished && datePublished.length > 1) {
                    pubDate = detailResponse.match(/"datePublished": ?"(.*?)",/)[1];
                } else {
                    // uploadDate replaces datePublished for video articles
                    const uploadDate = detailResponse.match(/"uploadDate": ?"(.*?)",/)[1];

                    pubDate = uploadDate && uploadDate.length > 1 ? uploadDate : content('div.date-simple > span:nth-child(2)').text();
                }

                item.title = content('h1').first().text();
                item.author = content('meta[name="author"]').attr('content');
                item.pubDate = pubDate;
                item.description = renderDescription(content('.article-featured-image, figure:has(> .rounded-featured-media)').html(), content('.wysiwyg').html() || content('.article__subhead').toString());

                return item;
            })
        )
    );

    return {
        title: $('title').first().text(),
        link: isRSS ? $('channel > link').text() : currentUrl,
        language: (isRSS ? $('channel > language').text() : $('html').attr('lang')) as Language,
        item: items,
    };
}
