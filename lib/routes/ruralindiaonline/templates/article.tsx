import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

import { renderYoutube } from '@/routes/youtube/utils';

import type { Media } from '../utils';
import { getMediaUrl, rootUrl } from '../utils';

interface Credits {
    data: { attributes: { Name: string } } | null;
}

interface Paragraph {
    Paragraph?: string | null;
}

export type ContentBlock =
    | { __component: 'modular-content.text'; Text?: string | null }
    | { __component: 'modular-content.columnar-images-with-text'; Images?: Array<{ image?: Media; Caption?: string | null }> }
    | { __component: 'modular-content.full-width-image'; full_width_image?: Media; caption?: string | null; credits?: Credits }
    | { __component: 'modular-content.single-caption-mul-img'; images?: Array<{ image?: Media }>; caption?: string | null; credits?: Credits }
    | { __component: 'modular-content.text-quote-image'; Image?: Media; Image_caption?: string | null; Quote?: string | null; credits?: Credits; content?: Paragraph[] }
    | { __component: 'modular-content.columnar-text'; Content?: Paragraph[] }
    | { __component: 'modular-content.video-embed-url'; video_embed_url?: string | null; Video_caption?: string | null }
    | { __component: 'modular-content.video-with-quote'; Video?: string | null; Quote?: string | null; Video_caption?: string | null }
    | { __component: 'modular-content.audio-embed-url'; audio_embed_url?: string | null; caption?: string | null; content?: string | null }
    | { __component: 'modular-content.page-reference-with-text'; Text_Content?: string | null; article?: { data: { attributes: { Title: string; slug: string } } | null } };

// The CMS keeps inline font styles pasted from word processors; drop them so feed readers apply their own typography
const Html = ({ html }: { html?: string | null }) => (html ? raw(html.replaceAll(/\sstyle="[^"]*"/g, '')) : null);

const Caption = ({ html, credits }: { html?: string | null; credits?: Credits }) => {
    const credit = credits?.data?.attributes.Name?.trim();
    if (!html && !credit) {
        return null;
    }
    return (
        <figcaption>
            <Html html={html} />
            {credit && (
                <p>
                    <small>Photo: {credit}</small>
                </p>
            )}
        </figcaption>
    );
};

const Image = ({ media }: { media?: Media }) => {
    const src = getMediaUrl(media);
    return src ? <img src={src} alt="" /> : null;
};

const Video = ({ url, caption }: { url?: string | null; caption?: string | null }) => (
    <figure>
        {raw(renderYoutube(true, url!.match(/(?:youtu\.be\/|[?&]v=|shorts\/)([\w-]{11})/)![1]))}
        <Caption html={caption} />
    </figure>
);

interface ArticleProps {
    strap?: string | null;
    cover?: string;
    youtubeUrl?: string | null;
    blocks: ContentBlock[];
}

export const renderArticle = ({ strap, cover, youtubeUrl, blocks }: ArticleProps): string =>
    renderToString(
        <>
            {strap && (
                <p>
                    <em>{strap}</em>
                </p>
            )}
            {cover && (
                <figure>
                    <img src={cover} alt="" />
                </figure>
            )}
            {youtubeUrl && <Video url={youtubeUrl} />}
            {blocks.map((block) => {
                switch (block.__component) {
                    case 'modular-content.text':
                        return <Html html={block.Text} />;
                    case 'modular-content.columnar-images-with-text':
                        return (
                            <>
                                {block.Images?.map((item) => (
                                    <figure>
                                        <Image media={item.image} />
                                        <Caption html={item.Caption} />
                                    </figure>
                                ))}
                            </>
                        );
                    case 'modular-content.full-width-image':
                        return (
                            <figure>
                                <Image media={block.full_width_image} />
                                <Caption html={block.caption} credits={block.credits} />
                            </figure>
                        );
                    case 'modular-content.single-caption-mul-img':
                        return (
                            <figure>
                                {block.images?.map((item) => (
                                    <Image media={item.image} />
                                ))}
                                <Caption html={block.caption} credits={block.credits} />
                            </figure>
                        );
                    case 'modular-content.text-quote-image':
                        return (
                            <>
                                {block.Quote && (
                                    <blockquote>
                                        <Html html={block.Quote} />
                                    </blockquote>
                                )}
                                <figure>
                                    <Image media={block.Image} />
                                    <Caption html={block.Image_caption} credits={block.credits} />
                                </figure>
                                {block.content?.map((item) => (
                                    <Html html={item.Paragraph} />
                                ))}
                            </>
                        );
                    case 'modular-content.columnar-text':
                        return (
                            <>
                                {block.Content?.map((item) => (
                                    <Html html={item.Paragraph} />
                                ))}
                            </>
                        );
                    case 'modular-content.video-embed-url':
                        return <Video url={block.video_embed_url} caption={block.Video_caption} />;
                    case 'modular-content.video-with-quote':
                        return (
                            <>
                                <Video url={block.Video} caption={block.Video_caption} />
                                {block.Quote && (
                                    <blockquote>
                                        <Html html={block.Quote} />
                                    </blockquote>
                                )}
                            </>
                        );
                    case 'modular-content.audio-embed-url':
                        return (
                            <figure>
                                <Html html={block.audio_embed_url} />
                                <Caption html={block.caption} />
                                <Html html={block.content} />
                            </figure>
                        );
                    case 'modular-content.page-reference-with-text': {
                        const article = block.article?.data?.attributes;
                        return (
                            <>
                                <Html html={block.Text_Content} />
                                {article && (
                                    <p>
                                        <a href={`${rootUrl}/article/${article.slug}`}>{article.Title}</a>
                                    </p>
                                )}
                            </>
                        );
                    }
                    default:
                        return null;
                }
            })}
        </>
    );
