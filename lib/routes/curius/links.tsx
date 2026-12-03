import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

import type { Route } from '@/types';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/links/:name',
    categories: ['social-media'],
    example: '/curius/links/yuu-yuu',
    parameters: { name: 'Username, can be found in URL' },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['curius.app/:name'],
        },
    ],
    name: 'User',
    maintainers: ['Ovler-Young'],
    handler,
};

async function handler(ctx) {
    const username = ctx.req.param('name');

    const trpc = async (procedure: string, input: Record<string, unknown>) => {
        const response = await got(`https://curius.app/trpc/${procedure}`, {
            searchParams: { input: JSON.stringify(input) },
            headers: {
                Referer: `https://curius.app/${username}`,
            },
        });
        return response.data.result.data;
    };

    const user = await trpc('user.getByHandle', { handle: username });
    const name = user.name;

    const { bookmarks } = await trpc('bookmark.listByHandle', { handle: username, page: 0, limit: 30 });

    const items = bookmarks.map((item) => ({
        title: item.link.title,
        description: renderDescription(item),
        link: item.link.url,
        pubDate: parseDate(item.createdAt),
        guid: `curius:${username}:${item.link.id}`,
    }));

    return {
        title: `${name} - Curius`,
        link: `https://curius.app/${username}`,
        description: `${name} - Curius`,
        item: items,
    };
}

const renderDescription = (item): string => {
    const fullText = item.link.snippet ? item.link.snippet.replaceAll('\n', '<br>') : '';
    const firstComment = item.notes?.length ? item.notes[0].text.slice(0, 100) : '';

    return renderToString(
        <>
            {fullText ? (
                <>
                    原文：{raw(fullText)}
                    <br />
                    <br />
                </>
            ) : null}
            {firstComment ? (
                <>
                    评论：{firstComment}
                    <br />
                    <br />
                </>
            ) : null}
            {item.highlights?.length ? (
                <>
                    评论：
                    {item.highlights.map((highlight, index) =>
                        highlight.comments?.length ? (
                            <span key={`${highlight.text}-${index}`}>
                                {highlight.text}
                                <br />
                                评论：{highlight.comments[0].text}
                                <br />
                            </span>
                        ) : (
                            <span key={`${highlight.text}-${index}`}>
                                <br />
                                标注：{highlight.text}
                                <br />
                            </span>
                        )
                    )}
                </>
            ) : null}
        </>
    );
};
