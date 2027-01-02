import { renderToString } from 'hono/jsx/dom/server';

interface DescriptionProps {
    image: string;
    imageAlt: string;
    blurb: string;
    facts: Array<{ label: string; value: string }>;
}

export const renderDescription = ({ image, imageAlt, blurb, facts }: DescriptionProps): string =>
    renderToString(
        <>
            <figure>
                <img src={image} alt={imageAlt} />
            </figure>
            <p>{blurb}</p>
            <ul>
                {facts.map((fact) => (
                    <li>
                        <strong>{fact.label}:</strong> {fact.value}
                    </li>
                ))}
            </ul>
        </>
    );
