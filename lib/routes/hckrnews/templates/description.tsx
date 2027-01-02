import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

interface DescriptionProps {
    text?: string;
    commentsUrl: string;
    points: number;
    comments?: number;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export const renderDescription = ({ text, commentsUrl, points, comments }: DescriptionProps) =>
    renderToString(
        <>
            {text ? <div>{raw(text)}</div> : null}
            <p>
                {plural(points, 'point')}
                {comments === undefined ? null : ` · ${plural(comments, 'comment')}`} · <a href={commentsUrl}>Discussion on Hacker News</a>
            </p>
        </>
    );
