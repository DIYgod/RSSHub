import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';

import ofetch from '@/utils/ofetch';

export const rootUrl = 'https://stackoverflow.blog';

// Public Sanity dataset that backs stackoverflow.blog
const queryUrl = 'https://jo7n4k8s.apicdn.sanity.io/v2023-05-03/data/query/production';
const imageBaseUrl = 'https://cdn.stackoverflow.co/images/jo7n4k8s/production';

interface Span {
    _type: string;
    text?: string;
    marks?: string[];
}

interface MarkDef {
    _key: string;
    _type: string;
    href?: string;
    // dereferenced blogPost / blogTag targets
    slug?: string;
    publishedAt?: string;
}

export interface ImageField {
    alt?: string;
    caption?: string;
    asset?: { _ref?: string };
}

export interface Block extends ImageField {
    _key: string;
    _type: string;
    style?: string;
    listItem?: 'bullet' | 'number';
    level?: number;
    children?: Span[];
    markDefs?: MarkDef[] | null;
    url?: string;
    code?: string;
    language?: string;
    rows?: Array<{ cells?: string[] }>;
    hashed_id?: string;
    headline?: string;
    linkType?: string;
    link?: string;
    text?: string;
    paragraph?: Block[];
}

type QueryParam = string | number | boolean;

export const querySanity = async <T,>(query: string, params: Record<string, QueryParam> = {}) => {
    const response = await ofetch<{ result: T }>(queryUrl, {
        query: {
            query,
            ...Object.fromEntries(Object.entries(params).map(([key, value]) => [`$${key}`, JSON.stringify(value)])),
        },
    });
    return response.result;
};

// Dereference internal post/tag links inside Portable Text so they can be turned into URLs
export const portableTextProjection = `{
    ...,
    markDefs[]{
        ...,
        _type == "blogPost" => { "slug": reference->slug.current, "publishedAt": reference->publishedAt },
        _type == "blogTag" => { "slug": reference->slug.current }
    }
}`;

// Post URLs are /YYYY/MM/DD/slug/ using the UTC publish date
export const postUrl = (slug: string, publishedAt: string) => `${rootUrl}/${publishedAt.slice(0, 10).replaceAll('-', '/')}/${slug}/`;

export const imageUrl = (image?: ImageField) => {
    const match = image?.asset?._ref?.match(/^image-(\w+-\d+x\d+)-(\w+)$/);
    return match ? `${imageBaseUrl}/${match[1]}.${match[2]}` : undefined;
};

const headingTags = { h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6' } as const;
const decoratorTags = { strong: 'strong', em: 'em', code: 'code', underline: 'u', 'strike-through': 's' } as const;

const isHeading = (style: string): style is keyof typeof headingTags => Object.hasOwn(headingTags, style);
const isDecorator = (mark: string): mark is keyof typeof decoratorTags => Object.hasOwn(decoratorTags, mark);

const withLineBreaks = (text: string): Child[] => text.split('\n').flatMap((line, index) => (index === 0 ? [line] : [<br />, line]));

const markHref = (def?: MarkDef) => {
    switch (def?._type) {
        case 'link':
            return def.href;
        case 'blogPost':
            return def.slug && def.publishedAt ? postUrl(def.slug, def.publishedAt) : undefined;
        case 'blogTag':
            return def.slug ? `${rootUrl}/${def.slug}/` : undefined;
        default:
            return;
    }
};

const renderSpans = (block: Block): Child[] => {
    const defs = new Map((block.markDefs ?? []).map((def) => [def._key, def]));
    return (block.children ?? []).map((span) => {
        let node: Child = <>{withLineBreaks(span.text ?? '')}</>;
        const marks = span.marks ?? [];
        for (const mark of marks) {
            if (isDecorator(mark)) {
                const Tag = decoratorTags[mark];
                node = <Tag>{node}</Tag>;
                continue;
            }
            const href = markHref(defs.get(mark));
            if (href) {
                node = <a href={href}>{node}</a>;
            }
        }
        return node;
    });
};

const isEmptyBlock = (block: Block) => (block.children ?? []).every((span) => !span.text?.trim());

const youtubeId = (url: URL) => {
    if (url.hostname === 'youtu.be') {
        return url.pathname.slice(1);
    }
    if (url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com')) {
        return url.searchParams.get('v') ?? url.pathname.match(/\/(?:embed|shorts|live)\/([\w-]+)/)?.[1];
    }
};

const Iframe = ({ src }: { src: string }) => <iframe src={src} width="640" height="360" frameborder="0" allowfullscreen></iframe>;

const renderEmbed = (block: Block) => {
    if (!block.url) {
        return null;
    }
    let src = block.url;
    try {
        const id = youtubeId(new URL(block.url));
        if (id) {
            src = `https://www.youtube-nocookie.com/embed/${id}`;
        }
    } catch {
        return null;
    }
    return (
        <figure>
            <Iframe src={src} />
            {block.caption ? <figcaption>{block.caption}</figcaption> : null}
        </figure>
    );
};

const renderTable = (rows: Array<{ cells?: string[] }> = []) => {
    const [head, ...body] = rows.filter((row) => row.cells?.length);
    if (!head) {
        return null;
    }
    return (
        <table>
            <thead>
                <tr>
                    {head.cells!.map((cell) => (
                        <th>{cell}</th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {body.map((row) => (
                    <tr>
                        {row.cells!.map((cell) => (
                            <td>{cell}</td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

const renderCustomBlock = (block: Block): Child => {
    switch (block._type) {
        case 'image': {
            const src = imageUrl(block);
            return src ? (
                <figure>
                    <img src={src} alt={block.alt ?? ''} />
                    {block.caption ? <figcaption>{block.caption}</figcaption> : null}
                </figure>
            ) : null;
        }
        case 'code':
            return block.code ? (
                <pre>
                    <code className={block.language ? `language-${block.language}` : undefined}>{block.code}</code>
                </pre>
            ) : null;
        case 'table':
            return renderTable(block.rows);
        case 'embed':
            return renderEmbed(block);
        case 'wistia':
            return block.hashed_id ? <Iframe src={`https://fast.wistia.net/embed/iframe/${block.hashed_id}`} /> : null;
        case 'html':
            return block.code ? raw(block.code) : null;
        case 'cta':
            // Skip newsletter sign-up forms, keep calls to action that point somewhere
            return block.linkType === 'external' && block.link ? (
                <aside>
                    {block.headline ? <h3>{block.headline}</h3> : null}
                    {renderBlocks(block.paragraph)}
                    <p>
                        <a href={block.link}>{block.text || block.link}</a>
                    </p>
                </aside>
            ) : null;
        default:
            return null;
    }
};

interface ListNode {
    tag: 'ul' | 'ol';
    items: Array<{ content: Child[]; sublists: ListNode[] }>;
}

const List = ({ list }: { list: ListNode }) => {
    const items = list.items.map((item) => (
        <li>
            {item.content}
            {item.sublists.map((sublist) => (
                <List list={sublist} />
            ))}
        </li>
    ));
    return list.tag === 'ol' ? <ol>{items}</ol> : <ul>{items}</ul>;
};

// Adds a list item block to the open lists, opening or closing lists for its level, and returns the new stack
const appendListItem = (stack: ListNode[], out: Child[], block: Block): ListNode[] => {
    const tag = block.listItem === 'number' ? 'ol' : 'ul';
    const level = Math.max(block.level ?? 1, 1);
    let open = stack.slice(0, level);
    if (open.length === level && open[level - 1].tag !== tag) {
        open = open.slice(0, level - 1);
    }
    while (open.length < level) {
        const list: ListNode = { tag, items: [] };
        const parent = open.at(-1);
        if (parent) {
            if (!parent.items.length) {
                parent.items.push({ content: [], sublists: [] });
            }
            parent.items.at(-1)!.sublists.push(list);
        } else {
            out.push(<List list={list} />);
        }
        open.push(list);
    }
    open.at(-1)!.items.push({ content: renderSpans(block), sublists: [] });
    return open;
};

const renderTextBlock = (block: Block): Child => {
    if (isEmptyBlock(block)) {
        return null;
    }
    const style = block.style ?? 'normal';
    if (style === 'blockquote') {
        return (
            <blockquote>
                <p>{renderSpans(block)}</p>
            </blockquote>
        );
    }
    const Tag = isHeading(style) ? headingTags[style] : 'p';
    return <Tag>{renderSpans(block)}</Tag>;
};

export function renderBlocks(blocks: Block[] = []): Child[] {
    const out: Child[] = [];
    // Open lists by nesting depth: stack[0] is level 1
    let stack: ListNode[] = [];

    for (const block of blocks) {
        if (block._type === 'block' && block.listItem) {
            stack = appendListItem(stack, out, block);
            continue;
        }
        stack = [];

        const rendered = block._type === 'block' ? renderTextBlock(block) : renderCustomBlock(block);
        if (rendered) {
            out.push(rendered);
        }
    }
    return out;
}

export const render = (node: Child) => renderToString(<>{node}</>);
