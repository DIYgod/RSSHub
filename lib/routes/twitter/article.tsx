import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';
import type { JSX } from 'hono/jsx/jsx-runtime';

import markdownIt from '@/utils/markdown-it';

const md = markdownIt();
const SELF_ARTICLE_URL_RE = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[^/]+\/article\/(\d+)(?:[/?#]|$)/i;
const HTTP_URL_RE = /^https?:\/\//i;
const DIGITS_RE = /^\d+$/;
const blockTags = new Map<string, 'h2' | 'h3' | 'h4' | 'blockquote'>([
    ['header-one', 'h2'],
    ['header-two', 'h3'],
    ['header-three', 'h4'],
    ['blockquote', 'blockquote'],
]);
const styleTags = new Map<string, 'strong' | 'em' | 'del' | 'code' | 'u'>([
    ['bold', 'strong'],
    ['italic', 'em'],
    ['strikethrough', 'del'],
    ['code', 'code'],
    ['underline', 'u'],
]);

interface ArticleBlock {
    text?: string;
    type?: string;
    inlineStyleRanges?: Array<{ offset: number; length: number; style: string }>;
    entityRanges?: Array<{ offset: number; length: number; key: number | string }>;
}
interface ArticleMediaEntity {
    media_id?: string;
    media_info?: {
        __typename?: string;
        original_img_url?: string;
        variants?: Array<{ bit_rate?: number; content_type?: string; url?: string }>;
        video_info?: { variants?: Array<{ bit_rate?: number; content_type?: string; url?: string }> };
    };
}
interface ArticleEntity {
    type?: string;
    data?: { url?: string; markdown?: string; caption?: string; tweetId?: string; mediaItems?: Array<{ mediaId?: string }> };
}
interface Article {
    rest_id?: string;
    title?: string;
    preview_text?: string;
    plain_text?: string;
    cover_media?: ArticleMediaEntity;
    media_entities?: ArticleMediaEntity[];
    content_state?: { blocks?: ArticleBlock[]; entityMap?: Array<{ key?: number | string; value?: ArticleEntity }> | object };
}

const isHttpUrl = (value?: string): value is string => Boolean(value && HTTP_URL_RE.test(value));
const getMediaImageUrl = (media?: ArticleMediaEntity): string | undefined => {
    const info = media?.media_info;
    return info && (!info.__typename || info.__typename === 'ApiImage') && isHttpUrl(info.original_img_url) ? info.original_img_url : undefined;
};
const getBestMp4Url = (media?: ArticleMediaEntity): string | undefined => {
    const variants = media?.media_info?.variants ?? media?.media_info?.video_info?.variants ?? [];
    let bestUrl: string | undefined;
    let bestBitrate = -1;
    for (const variant of variants) {
        if (!isHttpUrl(variant.url)) {
            continue;
        }
        const bitrate = variant.bit_rate ?? 0;
        if (!(variant.content_type === 'video/mp4' || /\.mp4(?:[?#]|$)/i.test(variant.url)) || (bestUrl !== undefined && bitrate <= bestBitrate)) {
            continue;
        }
        bestUrl = variant.url;
        bestBitrate = bitrate;
    }
    return bestUrl;
};
const indexMedia = (article?: Article) => new Map((article?.media_entities ?? []).flatMap((m) => (m.media_id === undefined ? [] : [[m.media_id, m]])));
const indexEntities = (article?: Article): Map<string, ArticleEntity> => {
    const entityMap = article?.content_state?.entityMap;
    if (!entityMap || typeof entityMap !== 'object') {
        return new Map();
    }
    if (Array.isArray(entityMap)) {
        return new Map(entityMap.flatMap((e: { key?: number | string; value?: ArticleEntity }): Array<[string, ArticleEntity]> => (e.key === undefined || !e.value ? [] : [[String(e.key), e.value]])));
    }
    return new Map(Object.entries(entityMap) as Array<[string, ArticleEntity]>);
};
const hasRenderableMedia = (media?: ArticleMediaEntity) => Boolean(getMediaImageUrl(media) || getBestMp4Url(media));
const splitWithBreaks = (text: string) => text.split('\n').flatMap((part, idx) => (idx > 0 ? [<br />, part] : [part]).filter((x) => x !== ''));

const getAtomicMedia = (block: ArticleBlock, entities: Map<string, ArticleEntity>, mediaById: Map<string, ArticleMediaEntity>) =>
    (block.entityRanges ?? []).flatMap((range) => {
        const entity = entities.get(String(range.key));
        return entity?.type === 'MEDIA' ? (entity.data?.mediaItems ?? []).flatMap((item) => (item.mediaId !== undefined && mediaById.has(item.mediaId) ? [mediaById.get(item.mediaId)!] : [])) : [];
    });
const collectReferencedImageUrls = (blocks: ArticleBlock[], entities: Map<string, ArticleEntity>, mediaById: Map<string, ArticleMediaEntity>, formatImageUrl: (url: string) => string) =>
    new Set(
        blocks
            .filter((b) => b.type === 'atomic')
            .flatMap((b) =>
                getAtomicMedia(b, entities, mediaById).flatMap((m) => {
                    const url = getMediaImageUrl(m);
                    return url ? [formatImageUrl(url)] : [];
                })
            )
    );

const renderInline = (block: ArticleBlock, entities: Map<string, ArticleEntity>): Array<JSX.Element | string> => {
    const text = block.text ?? '';
    const chars: string[] = [];
    for (const ch of text) {
        chars.push(ch);
    }
    if (chars.length === 0) {
        return [];
    }
    const styles = block.inlineStyleRanges ?? [];
    const entityRanges = block.entityRanges ?? [];
    const bounds = new Set<number>([0, chars.length]);
    for (const range of [...styles, ...entityRanges]) {
        bounds.add(Math.max(0, Math.min(chars.length, range.offset)));
        bounds.add(Math.max(0, Math.min(chars.length, range.offset + range.length)));
    }
    const sorted = [...bounds].toSorted((a, b) => a - b);
    const out: Array<JSX.Element | string> = [];
    for (let i = 0; i < sorted.length - 1; i++) {
        const start = sorted[i];
        const end = sorted[i + 1];
        if (start >= end) {
            continue;
        }
        let node: JSX.Element | string = <>{splitWithBreaks(chars.slice(start, end).join(''))}</>;
        for (const range of styles) {
            const Tag = range.offset < end && range.offset + range.length > start ? styleTags.get(range.style.toLowerCase()) : undefined;
            if (Tag) {
                node = <Tag>{node}</Tag>;
            }
        }
        for (const range of entityRanges) {
            const entity = range.offset < end && range.offset + range.length > start ? entities.get(String(range.key)) : undefined;
            if (entity?.type === 'LINK' && isHttpUrl(entity.data?.url)) {
                node = (
                    <a href={entity.data.url} target="_blank" rel="noopener noreferrer">
                        {node}
                    </a>
                );
            }
        }
        out.push(node);
    }
    return out;
};

const renderAtomic = (block: ArticleBlock, entities: Map<string, ArticleEntity>, mediaById: Map<string, ArticleMediaEntity>, formatImageUrl: (url: string) => string): JSX.Element[] => {
    const nodes: JSX.Element[] = [];
    const ranges = block.entityRanges ?? [];
    for (const range of ranges) {
        const entity = entities.get(String(range.key));
        if (!entity) {
            continue;
        }
        if (entity.type === 'DIVIDER') {
            nodes.push(<hr />);
        } else if (entity.type === 'MARKDOWN' && entity.data?.markdown) {
            nodes.push(<>{raw(md.render(entity.data.markdown))}</>);
        } else if (entity.type === 'TWEET' && entity.data?.tweetId && DIGITS_RE.test(entity.data.tweetId)) {
            const href = `https://x.com/i/status/${entity.data.tweetId}`;
            nodes.push(
                <blockquote>
                    <a href={href}>{href}</a>
                </blockquote>
            );
        } else if (entity.type === 'MEDIA') {
            const items = entity.data?.mediaItems ?? [];
            const mediaNodes = items.flatMap((item) => {
                const media = item.mediaId === undefined ? undefined : mediaById.get(item.mediaId);
                const imgUrl = getMediaImageUrl(media);
                const mp4Url = imgUrl ? undefined : getBestMp4Url(media);
                return imgUrl ? [<img src={formatImageUrl(imgUrl)} alt={entity.data?.caption ?? ''} />] : mp4Url ? [<video controls src={mp4Url} />] : [];
            });
            if (mediaNodes.length > 0) {
                nodes.push(
                    <figure>
                        {mediaNodes}
                        {entity.data?.caption ? <figcaption>{entity.data.caption}</figcaption> : null}
                    </figure>
                );
            }
        }
    }
    return nodes;
};

export const isSelfArticleUrl = (expandedUrl?: string, article?: Article): boolean => Boolean(expandedUrl && article?.rest_id && expandedUrl.match(SELF_ARTICLE_URL_RE)?.[1] === article.rest_id);

export const formatArticleTitle = (commentText: string, article?: Article): string => {
    if (article?.title) {
        return !commentText || commentText === article.title ? article.title : `${commentText} — ${article.title}`;
    }
    return commentText || (article?.rest_id ? `https://x.com/i/article/${article.rest_id}` : '');
};

export const getArticleImageUrls = (article: Article | undefined, formatImageUrl: (url: string) => string): string[] => {
    const coverUrl = getMediaImageUrl(article?.cover_media);
    const urls = collectReferencedImageUrls(article?.content_state?.blocks ?? [], indexEntities(article), indexMedia(article), formatImageUrl);
    return [...(coverUrl ? new Set([formatImageUrl(coverUrl), ...urls]) : urls)];
};

export const hasArticleMedia = (article?: Article): boolean => {
    if (getMediaImageUrl(article?.cover_media)) {
        return true;
    }
    const blocks = article?.content_state?.blocks ?? [];
    const entities = indexEntities(article);
    const mediaById = indexMedia(article);
    return blocks.some((block) => block.type === 'atomic' && getAtomicMedia(block, entities, mediaById).some((m) => hasRenderableMedia(m)));
};

export const renderArticle = (article: Article | undefined, formatImageUrl: (url: string) => string, includeTitle: boolean): string => {
    if (!article) {
        return '';
    }
    const blocks = article.content_state?.blocks ?? [];
    const entities = indexEntities(article);
    const mediaById = indexMedia(article);
    const referencedImages = collectReferencedImageUrls(blocks, entities, mediaById, formatImageUrl);
    const coverUrl = getMediaImageUrl(article.cover_media);
    const formattedCover = coverUrl ? formatImageUrl(coverUrl) : undefined;
    const coverNode =
        formattedCover && !referencedImages.has(formattedCover) ? (
            <figure>
                <img src={formattedCover} alt={article.title ?? ''} />
            </figure>
        ) : null;

    const bodyNodes: JSX.Element[] = [];
    let listKind: 'ul' | 'ol' | undefined;
    let listEntries: JSX.Element[] = [];
    for (const block of blocks) {
        const nextKind = block.type === 'unordered-list-item' ? 'ul' : block.type === 'ordered-list-item' ? 'ol' : undefined;
        if (listKind && listKind !== nextKind) {
            const ListTag = listKind;
            bodyNodes.push(<ListTag>{listEntries}</ListTag>);
            listKind = undefined;
            listEntries = [];
        }
        if (nextKind) {
            listKind = nextKind;
            listEntries.push(<li>{renderInline(block, entities)}</li>);
            continue;
        }
        const Tag = block.type ? blockTags.get(block.type) : undefined;
        if (block.type === 'atomic') {
            bodyNodes.push(...renderAtomic(block, entities, mediaById, formatImageUrl));
        } else if (block.type === 'code-block') {
            bodyNodes.push(
                <pre>
                    <code>{block.text ?? ''}</code>
                </pre>
            );
        } else if (Tag) {
            bodyNodes.push(<Tag>{renderInline(block, entities)}</Tag>);
        } else if ((block.text ?? '').trim() || block.entityRanges?.length) {
            bodyNodes.push(<p>{renderInline(block, entities)}</p>);
        }
    }
    if (listKind) {
        const ListTag = listKind;
        bodyNodes.push(<ListTag>{listEntries}</ListTag>);
    }

    if (bodyNodes.length === 0) {
        const paras = (article.plain_text || article.preview_text)?.split(/\r?\n\r?\n/) ?? [];
        for (const para of paras) {
            if (para.trim()) {
                bodyNodes.push(<p>{splitWithBreaks(para)}</p>);
            }
        }
        if (!article.plain_text && article.rest_id) {
            const href = `https://x.com/i/article/${article.rest_id}`;
            bodyNodes.push(
                <p>
                    <a href={href}>{href}</a>
                </p>
            );
        }
    }

    const heading = includeTitle && article.title ? <h2>{article.title}</h2> : null;
    if (!heading && !coverNode && bodyNodes.length === 0) {
        return '';
    }
    return renderToString(
        <div className="rsshub-article">
            {heading}
            {coverNode}
            {bodyNodes}
        </div>
    );
};
