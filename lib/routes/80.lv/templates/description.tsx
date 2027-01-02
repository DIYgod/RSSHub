import { load } from 'cheerio';
import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';

import { renderYoutube } from '@/routes/youtube/utils';

export interface ArticleDetail {
    title: string;
    subtitle: string;
    description: string;
    content: Array<{
        type: string;
        content: {
            text?: string;
            isQuote?: boolean;
            isLink?: boolean;
            url: string;
            value: string;
            image: { url?: { original: string } };
            images: Array<{ url: { original: string } }>;
        };
    }>;
    aside?: { author?: { name: string }; interviewer?: { name: string }; date?: string; tags?: Array<{ name: string }> };
    meta?: { 'article-article:published_time'?: { content: string } };
}

const sanitize = (html = '') => {
    const $ = load(html, null, false);
    $('script').remove();
    $('a').attr('href', (_, href) => new URL(href, 'https://80.lv').href);
    $('p, div')
        .filter((_, el) => !$(el).text().trim() && $('img, iframe, video, audio, pre, table, blockquote, svg, hr', el).length === 0)
        .remove();
    return $.html();
};

export const renderArticleDescription = (detail: ArticleDetail) => {
    const nodes = detail.content.flatMap(({ type, content }) => {
        let node: Child;
        switch (type) {
            case 'editor':
                node = raw(sanitize(content.text));
                break;
            case 'image-widget': {
                const text = content.text?.trim();
                const url = content.image.url as string | { original: string };
                const src = typeof url === 'string' ? url : url.original;
                node = (
                    <figure>
                        <img src={src} alt={text ?? ''} />
                        {text ? (
                            <figcaption>
                                <p>{content.isLink ? <a href={content.url}>{text}</a> : text}</p>
                            </figcaption>
                        ) : null}
                    </figure>
                );
                break;
            }
            case 'image-link': {
                const href = content.url.trim();
                node = (
                    <figure>
                        <a href={href}>
                            <img src={content.image.url!.original} alt={content.text} />
                        </a>
                        <figcaption>
                            <a href={href}>{content.text}</a>
                        </figcaption>
                    </figure>
                );
                break;
            }
            case 'images':
                node = (
                    <>
                        {content.images.map((image) => (
                            <figure>
                                <img src={image.url.original} alt="" />
                            </figure>
                        ))}
                    </>
                );
                break;
            case 'video':
                node = content.url.startsWith('https://www.youtube.com/embed/') ? raw(renderYoutube(true, content.url.split('/embed/', 2)[1])) : <iframe src={content.url} allowfullscreen />;
                break;
            case 'iframe':
                node = <iframe src={load(content.value, null, false)('iframe').attr('src')} allowfullscreen />;
                break;
            case 'twitter':
                node = (
                    <blockquote className="twitter-tweet">
                        <a href={content.url}>{content.url}</a>
                    </blockquote>
                );
                break;
            case 'instagram-blockquote': {
                const $ = load(content.value, null, false);
                node = (
                    <blockquote className="instagram-media">
                        <a href={$('[data-instgrm-permalink]').attr('data-instgrm-permalink')}>{$('a[href]').first().text().trim()}</a>
                    </blockquote>
                );
                break;
            }
            case 'author-quote':
                node = (
                    <>
                        <blockquote>{raw(sanitize(content.text))}</blockquote>
                        {content.image.url ? (
                            <figure>
                                <img src={content.image.url.original} alt="" />
                            </figure>
                        ) : null}
                    </>
                );
                break;
            default:
                return [];
        }
        return { node, isQuote: content.isQuote };
    });
    const body = nodes.map(({ node, isQuote }, i) => {
        if (!isQuote) {
            return node;
        }
        if (nodes[i - 1]?.isQuote) {
            return null;
        }
        const end = nodes.findIndex((next, j) => j > i && !next.isQuote);
        return <blockquote>{nodes.slice(i, end === -1 ? undefined : end).map((quote) => quote.node)}</blockquote>;
    });

    return renderToString(
        <>
            {raw(sanitize(detail.description))}
            {body}
        </>
    );
};
