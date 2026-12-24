import { raw } from 'hono/html';
import type { Child } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';

import { renderYoutube } from '@/routes/youtube/utils';
import ofetch from '@/utils/ofetch';

export const rootUrl = 'https://stackoverflow.blog';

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

export const querySanity = async <T,>(query: string, limit: number) => {
    // Public Sanity dataset that backs stackoverflow.blog
    const response = await ofetch<{ result: T }>('https://jo7n4k8s.apicdn.sanity.io/v2023-05-03/data/query/production', {
        query: { query, $limit: limit },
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
    return match ? `https://cdn.stackoverflow.co/images/jo7n4k8s/production/${match[1]}.${match[2]}` : undefined;
};

const headingTags = { h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6' } as const;
const decoratorTags = { strong: 'strong', em: 'em', code: 'code', underline: 'u', 'strike-through': 's' } as const;

const renderSpans = (block: Block): Child[] => {
    const defs = new Map(block.markDefs!.map((def) => [def._key, def]));
    return block.children!.map((span) => {
        let node: Child = <>{span.text!.split('\n').flatMap((line, index) => (index === 0 ? [line] : [<br />, line]))}</>;
        for (const mark of span.marks!) {
            const Tag = decoratorTags[mark as keyof typeof decoratorTags];
            if (Tag) {
                node = <Tag>{node}</Tag>;
                continue;
            }
            const def = defs.get(mark);
            const href = def?._type === 'blogPost' ? postUrl(def.slug!, def.publishedAt!) : def?._type === 'blogTag' ? `${rootUrl}/${def.slug}/` : def?.href;
            if (href) {
                node = <a href={href}>{node}</a>;
            }
        }
        return node;
    });
};

const Iframe = ({ src }: { src: string }) => <iframe src={src} width="640" height="360" frameborder="0" allowfullscreen></iframe>;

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

const renderCustomBlock = (block: Block): Child => {
    switch (block._type) {
        case 'image':
            return (
                <figure>
                    <img src={imageUrl(block)} alt={block.alt ?? ''} />
                    {block.caption ? <figcaption>{block.caption}</figcaption> : null}
                </figure>
            );
        case 'code':
            return (
                <pre>
                    <code className={block.language ? `language-${block.language}` : undefined}>{block.code}</code>
                </pre>
            );
        case 'table': {
            const [head, ...body] = block.rows!;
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
        }
        case 'embed': {
            const url = new URL(block.url!);
            const id =
                url.hostname === 'youtu.be' ? url.pathname.slice(1) : url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com') ? (url.searchParams.get('v') ?? url.pathname.match(/\/embed\/([\w-]+)/)?.[1]) : undefined;
            return (
                <figure>
                    {id ? raw(renderYoutube(true, id)) : <Iframe src={block.url!} />}
                    {block.caption ? <figcaption>{block.caption}</figcaption> : null}
                </figure>
            );
        }
        case 'wistia':
            return <Iframe src={`https://fast.wistia.net/embed/iframe/${block.hashed_id}`} />;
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

export function renderBlocks(blocks: Block[] = []): Child[] {
    const out: Child[] = [];
    // Open lists by nesting depth: stack[0] is level 1
    let stack: ListNode[] = [];

    for (const block of blocks) {
        if (block._type === 'block' && block.listItem) {
            stack = stack.slice(0, block.level);
            if (stack.length < block.level!) {
                const list: ListNode = { tag: block.listItem === 'number' ? 'ol' : 'ul', items: [] };
                const parent = stack.at(-1);
                if (parent) {
                    parent.items.at(-1)!.sublists.push(list);
                } else {
                    out.push(<List list={list} />);
                }
                stack.push(list);
            }
            stack.at(-1)!.items.push({ content: renderSpans(block), sublists: [] });
            continue;
        }
        stack = [];

        if (block._type !== 'block') {
            out.push(renderCustomBlock(block));
            continue;
        }
        if (block.children!.every((span) => !span.text?.trim())) {
            continue;
        }
        const Tag = headingTags[block.style as keyof typeof headingTags] ?? 'p';
        out.push(
            block.style === 'blockquote' ? (
                <blockquote>
                    <p>{renderSpans(block)}</p>
                </blockquote>
            ) : (
                <Tag>{renderSpans(block)}</Tag>
            )
        );
    }
    return out;
}

export const render = (node: Child) => renderToString(<>{node}</>);
