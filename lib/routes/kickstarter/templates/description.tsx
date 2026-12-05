import { renderToString } from 'hono/jsx/dom/server';

interface DescriptionProps {
    image?: string;
    imageAlt: string;
    blurb?: string;
    facts: Array<{ label: string; value: string }>;
}

export const renderDescription = ({ image, imageAlt, blurb, facts }: DescriptionProps): string =>
    renderToString(
        <>
            {image && (
                <figure>
                    <img src={image} alt={imageAlt} />
                </figure>
            )}
            {blurb && <p>{blurb}</p>}
            {facts.length > 0 && (
                <ul>
                    {facts.map((fact) => (
                        <li>
                            <strong>{fact.label}:</strong> {fact.value}
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
