import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

interface FitRow {
    heading: string;
    text: string;
}

interface DescriptionProps {
    tagline?: string;
    body?: string;
    fitTitle?: string;
    fitRows?: FitRow[];
    website?: string;
}

export const renderDescription = ({ tagline, body, fitTitle, fitRows = [], website }: DescriptionProps): string =>
    renderToString(
        <>
            {tagline && (
                <p>
                    <em>{tagline}</em>
                </p>
            )}
            {body && raw(body)}
            {fitRows.length > 0 && (
                <>
                    <h3>{fitTitle}</h3>
                    {fitRows.map((row) => (
                        <>
                            <h4>{row.heading}</h4>
                            <p>{row.text}</p>
                        </>
                    ))}
                </>
            )}
            {website && (
                <p>
                    <a href={website}>Visit website</a>
                </p>
            )}
        </>
    );
