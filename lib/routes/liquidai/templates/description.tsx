import { renderToString } from 'hono/jsx/dom/server';

export const renderInteractiveLink = (url: string, title?: string) =>
    renderToString(
        <p>
            <a href={url}>View interactive chart: {title}</a>
        </p>
    );
