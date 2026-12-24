import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

interface SupabaseArticleContent {
    heroImageUrl: string;
    heroAlt?: string;
    bodyHtml: string;
}

export const renderArticleDescription = (article: SupabaseArticleContent): string =>
    renderToString(
        <>
            <figure>
                <img src={article.heroImageUrl} alt={article.heroAlt} />
            </figure>
            {raw(article.bodyHtml)}
        </>
    );
