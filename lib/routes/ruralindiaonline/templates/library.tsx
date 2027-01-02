import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

export type LibraryBlock =
    | { __component: 'library.attributes'; AttributeTitle?: string | null; AttributeText?: string | null }
    | { __component: 'library.focus'; Focus?: string | null }
    | { __component: 'library.highlights'; highlights?: string | null }
    | { __component: 'library.footnote'; Footnote?: string | null }
    | { __component: 'library.volunteer-credits'; VolunteerCreditTitle?: string | null; VolunteerName?: string | null };

interface LibraryProps {
    image?: string;
    title: string;
    blocks: LibraryBlock[];
    document?: string;
    // Already in the item's author field, so it is left out of the credits list
    author?: string;
}

export const renderLibrary = ({ image, title, blocks, document, author }: LibraryProps): string => {
    const attributes = blocks
        .filter((block) => block.__component === 'library.attributes')
        .map((attribute) => {
            const lines = attribute.AttributeText!.split(/\n+/).map((line) => line.trim());
            return { title: attribute.AttributeTitle, lines: author && lines[0] === author ? lines.slice(1) : lines };
        })
        .filter((attribute) => attribute.lines.length > 0);

    return renderToString(
        <>
            <figure>
                <img src={image} alt={title} />
            </figure>
            {attributes.length > 0 && (
                <ul>
                    {attributes.map((attribute) => (
                        <li>
                            <strong>{attribute.title}:</strong>{' '}
                            {attribute.lines.map((line, index) => (
                                <>
                                    {index > 0 && <br />}
                                    {line}
                                </>
                            ))}
                        </li>
                    ))}
                </ul>
            )}
            {blocks.map((block) => block.__component === 'library.focus' && raw(block.Focus))}
            {blocks.some((block) => block.__component === 'library.highlights') && (
                <>
                    <h3>Highlights</h3>
                    {blocks.map((block) => block.__component === 'library.highlights' && raw(block.highlights))}
                </>
            )}
            {blocks.map((block) => block.__component === 'library.footnote' && raw(block.Footnote))}
            {blocks.map(
                (block) =>
                    block.__component === 'library.volunteer-credits' && (
                        <p>
                            <small>
                                {block.VolunteerCreditTitle}: {block.VolunteerName}
                            </small>
                        </p>
                    )
            )}
            {document && (
                <p>
                    <a href={document}>Download the report (PDF)</a>
                </p>
            )}
        </>
    );
};
