import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

interface DescriptionLink {
    text: string;
    href: string;
}

interface DescriptionProps {
    image?: string;
    imageAlt?: string;
    tagline?: string;
    body: string;
    links: DescriptionLink[];
}

export const renderDescription = ({ image, imageAlt, tagline, body, links }: DescriptionProps): string =>
    renderToString(
        <>
            <figure>
                <img src={image} alt={imageAlt} />
            </figure>
            <p>
                <em>{tagline}</em>
            </p>
            {raw(body)}
            <ul>
                {links.map((link) => (
                    <li>
                        <a href={link.href}>{link.text}</a>
                    </li>
                ))}
            </ul>
        </>
    );
