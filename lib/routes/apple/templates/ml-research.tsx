import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

export const renderChartNotice = (href: string, heading: string): string =>
    renderToString(
        <p>
            <a href={href}>{heading ? `Interactive chart on Apple ML Research: ${heading}` : 'View interactive chart on Apple Machine Learning Research'}</a>
        </p>
    );

export const renderMlResearchDescription = (
    heroImage: string | undefined,
    heroImageAlt: string | undefined,
    heroVideo: string | undefined,
    bodyHtml: string | null,
    links: Array<{ label: string; href: string | undefined }>
): string =>
    renderToString(
        <>
            {heroImage ? (
                <figure>
                    <img src={heroImage} alt={heroImageAlt} />
                </figure>
            ) : null}
            {heroVideo ? <video src={heroVideo} controls preload="metadata"></video> : null}
            {raw(bodyHtml)}
            {links.length > 0 ? (
                <ul>
                    {links.map((item) => (
                        <li>
                            <a href={item.href}>{item.label}</a>
                        </li>
                    ))}
                </ul>
            ) : null}
        </>
    );
