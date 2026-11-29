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
}

export const renderLibrary = ({ image, title, blocks, document }: LibraryProps): string => {
    const attributes = blocks.filter((block) => block.__component === 'library.attributes' && block.AttributeTitle && block.AttributeText) as Array<Extract<LibraryBlock, { __component: 'library.attributes' }>>;
    const focus = blocks.filter((block) => block.__component === 'library.focus' && block.Focus) as Array<Extract<LibraryBlock, { __component: 'library.focus' }>>;
    const highlights = blocks.filter((block) => block.__component === 'library.highlights' && block.highlights) as Array<Extract<LibraryBlock, { __component: 'library.highlights' }>>;
    const footnotes = blocks.filter((block) => block.__component === 'library.footnote' && block.Footnote) as Array<Extract<LibraryBlock, { __component: 'library.footnote' }>>;
    const credits = blocks.filter((block) => block.__component === 'library.volunteer-credits' && block.VolunteerName) as Array<Extract<LibraryBlock, { __component: 'library.volunteer-credits' }>>;

    return renderToString(
        <>
            {image && (
                <figure>
                    <img src={image} alt={title} />
                </figure>
            )}
            {attributes.length > 0 && (
                <ul>
                    {attributes.map((block) => (
                        <li>
                            <strong>{block.AttributeTitle}:</strong>{' '}
                            {block
                                .AttributeText!.split(/\n+/)
                                .map((line) => line.trim())
                                .filter(Boolean)
                                .map((line, index) => (
                                    <>
                                        {index > 0 && <br />}
                                        {line}
                                    </>
                                ))}
                        </li>
                    ))}
                </ul>
            )}
            {focus.map((block) => raw(block.Focus))}
            {highlights.length > 0 && (
                <>
                    <h3>Highlights</h3>
                    {highlights.map((block) => raw(block.highlights))}
                </>
            )}
            {footnotes.map((block) => raw(block.Footnote))}
            {credits.map((block) => (
                <p>
                    <small>
                        {block.VolunteerCreditTitle ?? 'Credits'}: {block.VolunteerName}
                    </small>
                </p>
            ))}
            {document && (
                <p>
                    <a href={document}>Download the report (PDF)</a>
                </p>
            )}
        </>
    );
};
