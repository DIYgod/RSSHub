import { load } from 'cheerio';
import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';

import { renderYoutube } from '@/routes/youtube/utils';

interface SanityBlock {
    _type: string;
    style: string;
    listItem?: string;
    level: number;
    children: Array<{ _type: string; text: string; body?: string; marks: string[] }>;
    markDefs: Array<{ _key: string; _type: string; href: string; anchorLink: string }>;
    url: string;
    alt?: string;
    caption?: string;
    portableCaption?: SanityBlock[];
    code: string;
    language?: string;
    body?: string;
    html: string;
    rows: Array<{ cells: string[] }>;
    portableQuoteBody: SanityBlock[];
    portableAuthor?: SanityBlock[];
    posterUrl: string | null;
    playbackId: string;
    audioUrl: string;
    primaryCta?: { label?: string; url?: string };
    secondaryCta?: { label?: string; url?: string };
    title: string;
    items: Array<{ question: string; answer: SanityBlock[] }>;
}

export interface SanityPost {
    title: string;
    subtitle: string | null;
    slug: string;
    date: string;
    authors: string[];
    tags: string[][];
    heroUrl: string | null;
    heroAlt: string;
    ogUrl: string | null;
    keyTakeaways: SanityBlock[] | null;
    body: SanityBlock[];
}

export interface GhostPost {
    title: string;
    slug: string;
    html: string;
    published_at: string;
    feature_image: string;
    feature_image_alt: string | null;
    feature_image_caption: string | null;
    og_image: string | null;
    authors: Array<{ name: string }>;
    tags: Array<{ name: string }>;
}

interface List {
    tag: 'ul' | 'ol';
    items: Array<{ content: Child[]; lists: List[] }>;
}

const withLineBreaks = (text: string) => text.split('\n').flatMap((line, index) => (index === 0 ? [line] : [<br />, line]));

const renderSpans = ({ children, markDefs }: SanityBlock) =>
    children.map((span) => {
        if (span._type === 'latex') {
            return <code>{span.body?.trim()}</code>;
        }
        let node: Child = <>{withLineBreaks(span.text)}</>;
        for (const mark of span.marks) {
            const def = markDefs.find((markDef) => markDef._key === mark);
            if (def?._type === 'link') {
                node = <a href={new URL(def.href).href}>{node}</a>;
            } else if (def) {
                node = <span id={def.anchorLink}>{node}</span>;
            } else {
                const Tag = (mark === 'underline' ? 'u' : mark) as 'strong' | 'em' | 'code' | 'u' | 'sup' | 'sub';
                node = <Tag>{node}</Tag>;
            }
        }
        return node;
    });

const ListView = ({ list }: { list: List }) => {
    const Tag = list.tag;
    return (
        <Tag>
            {list.items.map((item) => (
                <li>
                    {item.content}
                    {item.lists.map((sub) => (
                        <ListView list={sub} />
                    ))}
                </li>
            ))}
        </Tag>
    );
};

function renderBlocks(blocks: SanityBlock[] = []): Child[] {
    const lists: List[] = [];
    return blocks.flatMap((block) => {
        if (block.listItem) {
            const tag = block.listItem === 'number' ? 'ol' : 'ul';
            let out: Child[] = [];
            lists.splice(block.level);
            if (lists[block.level - 1]?.tag !== tag) {
                lists.splice(block.level - 1);
                const list: List = { tag, items: [] };
                if (lists.length) {
                    lists.at(-1)!.items.at(-1)!.lists.push(list);
                } else {
                    out = [<ListView list={list} />];
                }
                lists.push(list);
            }
            lists.at(-1)!.items.push({ content: renderSpans(block), lists: [] });
            return out;
        }
        lists.length = 0;

        switch (block._type) {
            case 'block': {
                if (block.children.every((span) => !(span._type === 'latex' ? (span.body?.trim() ?? '') : span.text.trim()))) {
                    return [];
                }
                const Tag =
                    new Map<string, 'h2' | 'h3' | 'h4'>([
                        ['h1', 'h2'],
                        ['h2', 'h2'],
                        ['h3', 'h3'],
                        ['h4', 'h4'],
                        ['h5', 'h2'],
                        ['h6', 'h3'],
                    ]).get(block.style) ?? 'p';
                return <Tag>{renderSpans(block)}</Tag>;
            }
            case 'image': {
                if (!block.url) {
                    return [];
                }
                const caption = block.portableCaption?.length ? renderBlocks(block.portableCaption) : block.caption ? [<p>{block.caption}</p>] : [];
                return (
                    <figure>
                        <img src={block.url} alt={block.alt ?? ''} />
                        {caption.length ? <figcaption>{caption}</figcaption> : null}
                    </figure>
                );
            }
            case 'codeBlock':
                return (
                    <pre>
                        <code className={block.language ? `language-${block.language}` : undefined}>{block.code}</code>
                    </pre>
                );
            case 'latex':
                return (
                    <pre>
                        <code className="language-latex">{block.body?.trim()}</code>
                    </pre>
                );
            case 'tableBlock':
                return (
                    <table>
                        <thead>
                            <tr>
                                {block.rows[0].cells.map((cell) => (
                                    <th>{withLineBreaks(cell)}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {block.rows.slice(1).map((row) => (
                                <tr>
                                    {row.cells.map((cell) => (
                                        <td>{withLineBreaks(cell)}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                );
            case 'embedHTML': {
                const $ = load(block.html, null, false);
                $('style').remove();
                return raw($.html().trim());
            }
            case 'quoteBlock': {
                const author = renderBlocks(block.portableAuthor);
                return (
                    <blockquote>
                        {renderBlocks(block.portableQuoteBody)}
                        {author.length ? <cite>{author}</cite> : null}
                    </blockquote>
                );
            }
            case 'embeddedVideo':
                return (
                    <video controls poster={block.posterUrl ?? undefined}>
                        <source src={`https://stream.mux.com/${block.playbackId}.m3u8`} type="application/x-mpegURL" />
                    </video>
                );
            case 'audioEmbed':
                return <audio controls src={block.audioUrl}></audio>;
            case 'youtube': {
                const url = new URL(block.url.trim());
                return raw(renderYoutube(true, url.searchParams.get('v') ?? url.pathname.slice(1)));
            }
            case 'divider':
                return <hr />;
            case 'ctaButtons':
                return (
                    <p>
                        {[block.primaryCta, block.secondaryCta]
                            .filter((cta) => cta?.label)
                            .map((cta, index) => (
                                <>
                                    {index === 0 ? null : ' · '}
                                    <a href={cta?.url}>{cta?.label}</a>
                                </>
                            ))}
                    </p>
                );
            case 'blogFaqSection':
                return (
                    <>
                        <h2>{block.title}</h2>
                        {block.items.map((faq) => (
                            <>
                                <h3>{faq.question}</h3>
                                {renderBlocks(faq.answer)}
                            </>
                        ))}
                    </>
                );
            default:
                return [];
        }
    });
}

export const renderSanityDescription = (post: SanityPost) => {
    const subtitle = post.subtitle?.trim();
    const takeaways = renderBlocks(post.keyTakeaways ?? []);
    return renderToString(
        <>
            {post.heroUrl ? (
                <figure>
                    <img src={post.heroUrl} alt={post.heroAlt} />
                </figure>
            ) : null}
            {subtitle ? (
                <p>
                    <em>{subtitle}</em>
                </p>
            ) : null}
            {takeaways.length ? (
                <>
                    <h2>Key takeaways</h2>
                    {takeaways}
                </>
            ) : null}
            {renderBlocks(post.body)}
        </>
    );
};

export const renderGhostDescription = (post: GhostPost) => {
    const caption = load(post.feature_image_caption ?? '', null, false)
        .text()
        .trim();
    return renderToString(
        <>
            <figure>
                <img src={post.feature_image} alt={post.feature_image_alt ?? ''} />
                {caption ? <figcaption>{caption}</figcaption> : null}
            </figure>
            {raw(post.html.trim())}
        </>
    );
};
