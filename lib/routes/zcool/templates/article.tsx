import { renderToString } from 'hono/jsx/dom/server';
import type { JSX } from 'hono/jsx/jsx-runtime';

type ArticleNode = {
    type: string;
    attrs?: {
        href?: string;
        text?: string;
        level?: number;
        type?: number;
        src?: string;
        url?: string;
        cover?: string;
    };
    content?: ArticleNode[];
    text?: string;
    marks?: Array<{ type: string }>;
};

const headingTags = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
const blockTags = { paragraph: 'p', bullet_list: 'ul', ordered_list: 'ol', list_item: 'li', block_quote: 'blockquote' } as const;
const markTags = { bold: 'strong', italic: 'em', underline: 'u' } as const;

const TextNode = ({ node }: { node: ArticleNode }) => {
    const { text = '', marks = [] } = node;
    let content: JSX.Element | string = text;
    for (const { type } of marks) {
        const Tag = markTags[type];
        if (Tag) {
            content = <Tag>{content}</Tag>;
        }
    }
    return <>{content}</>;
};

const Content = ({ node }: { node: ArticleNode }) => {
    switch (node.type) {
        case 'text':
            return <TextNode node={node} />;
        case 'break':
            return <br />;
        case 'link':
            return <a href={node.attrs?.href}>{node.attrs?.text}</a>;
        case 'image':
        case 'seamlessImage':
            return <img src={node.attrs?.src} />;
        case 'video':
            // Type 4 is an uploaded file, the others are the players of other sites
            return node.attrs?.type === 4 ? <video src={node.attrs.src} poster={node.attrs.cover} controls /> : <iframe src={node.attrs?.url} allowfullscreen />;
        default: {
            const children = node.content?.map((child) => <Content node={child} />);
            const Tag = node.type === 'header' ? headingTags[(node.attrs?.level ?? 1) - 1] : blockTags[node.type];
            return Tag ? <Tag>{children}</Tag> : <>{children}</>;
        }
    }
};

export const renderArticle = (doc: ArticleNode): string => renderToString(<Content node={doc} />);
