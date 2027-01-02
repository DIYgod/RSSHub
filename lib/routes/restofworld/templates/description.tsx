import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

interface RestOfWorldArticleContent {
    dek: string;
    heroImageUrl?: string;
    heroAlt?: string;
    heroCaption: string;
    bodyHtml: string;
}

export const renderArticleDescription = (article: RestOfWorldArticleContent): string =>
    renderToString(
        <>
            <figure>
                <img src={article.heroImageUrl} alt={article.heroAlt} />
                {article.heroCaption && <figcaption>{article.heroCaption}</figcaption>}
            </figure>
            <p>
                <em>{article.dek}</em>
            </p>
            {raw(article.bodyHtml)}
        </>
    );
