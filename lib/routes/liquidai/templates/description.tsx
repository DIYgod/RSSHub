import { renderToString } from 'hono/jsx/dom/server';

export const renderInteractiveLink = (url: string, title?: string) =>
    renderToString(
        <p>
            <a href={url}>{title ? `View interactive chart: ${title}` : 'View interactive chart on Liquid AI'}</a>
        </p>
    );
