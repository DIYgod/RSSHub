import type { Child } from 'hono/jsx';
import { jsx } from 'hono/jsx';
import { renderToString } from 'hono/jsx/dom/server';

import type { MediaFields, NewsletterEntry, PostEntry, RichTextNode } from '../utils';
import { getImageSrc } from '../utils';

const markTags = new Map([
    ['bold', 'strong'],
    ['italic', 'em'],
    ['underline', 'u'],
    ['code', 'code'],
    ['strikethrough', 's'],
    ['subscript', 'sub'],
    ['superscript', 'sup'],
]);

const blockTags = new Map([
    ['blockquote', 'blockquote'],
    ['unordered-list', 'ul'],
    ['ordered-list', 'ol'],
    ['list-item', 'li'],
    ['heading-1', 'h1'],
    ['heading-2', 'h2'],
    ['heading-3', 'h3'],
    ['heading-4', 'h4'],
    ['heading-5', 'h5'],
    ['heading-6', 'h6'],
    ['table', 'table'],
    ['table-row', 'tr'],
    ['table-header-cell', 'th'],
    ['table-cell', 'td'],
]);

const renderMediaFigure = (media: { fields?: MediaFields } | undefined) => {
    const src = getImageSrc(media);
    const caption = media?.fields?.caption?.trim();
    return src ? (
        <figure>
            <img src={src} alt={media?.fields?.altText?.trim()} />
            {caption && <figcaption>{caption}</figcaption>}
        </figure>
    ) : null;
};

const renderNode = (node: RichTextNode): Child => {
    const children = (node.content ?? []).map((child) => renderNode(child));
    switch (node.nodeType) {
        case 'text': {
            if (!node.value) {
                return null;
            }
            const marks = node.marks ?? [];
            let output: Child = node.value;
            for (const mark of marks) {
                const tag = markTags.get(mark.type ?? '');
                output = tag ? jsx(tag, {}, output) : output;
            }
            return <span>{output}</span>;
        }
        case 'hr':
            return <hr />;
        case 'hyperlink':
            return <a href={node.data?.uri}>{children}</a>;
        case 'embedded-entry-inline': {
            const fields = node.data?.target?.fields;
            return fields ? (
                <span>
                    {fields.title?.trim()} (<code>{fields.shortCode}</code>)
                </span>
            ) : null;
        }
        case 'embedded-entry-block':
        case 'embedded-asset-block':
            return renderMediaFigure(node.data?.target);
        case 'document':
            return <>{children}</>;
        case 'paragraph':
            return (node.content ?? []).every((child) => child.nodeType === 'text' && !(child.value ?? '').trim()) ? null : <p>{children}</p>;
        default:
            return jsx(blockTags.get(node.nodeType ?? '') ?? 'div', {}, ...children);
    }
};

export const renderNewsletterDescription = (entry: NewsletterEntry): string => {
    const fields = entry.fields;
    return renderToString(
        <>
            {renderMediaFigure(fields?.openingAssetMedia)}
            {fields?.openingWordsRichText && renderNode(fields.openingWordsRichText)}
            {fields?.sections?.map((section) => {
                const sectionFields = section.fields;
                const title = sectionFields?.title?.trim();
                switch (section.sys?.contentType?.sys?.id) {
                    case 'newsletterSnackFact':
                        return (
                            <blockquote>
                                <p>
                                    <strong>Snack Fact</strong>
                                </p>
                                {sectionFields?.fact && renderNode(sectionFields.fact)}
                                {sectionFields?.url && (
                                    <p>
                                        <a href={sectionFields.url}>Source</a>
                                    </p>
                                )}
                            </blockquote>
                        );
                    case 'newsletterThisWeeksEarnings':
                        return (
                            <section>
                                <h2>{title}</h2>
                                <ul>
                                    {(['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const).map((day) => {
                                        const doc = sectionFields?.[day];
                                        return (
                                            doc && (
                                                <li>
                                                    <strong>
                                                        {day[0].toUpperCase()}
                                                        {day.slice(1)}:{' '}
                                                    </strong>
                                                    {renderNode(doc)}
                                                </li>
                                            )
                                        );
                                    })}
                                </ul>
                            </section>
                        );
                    default:
                        return (
                            <section>
                                {title && <h2>{title}</h2>}
                                {sectionFields?.body && renderNode(sectionFields.body)}
                            </section>
                        );
                }
            })}
        </>
    );
};

export const renderPostDescription = (entry: PostEntry): string => {
    const articleFields = entry.fields?.article?.fields;
    return renderToString(
        <>
            {renderMediaFigure(articleFields?.image ?? articleFields?.assetMedia)}
            {articleFields?.bodyContentAboveTheFold && renderNode(articleFields.bodyContentAboveTheFold)}
            {articleFields?.bodyContent && renderNode(articleFields.bodyContent)}
            {articleFields?.bodyContentBelowTheFold && renderNode(articleFields.bodyContentBelowTheFold)}
        </>
    );
};
