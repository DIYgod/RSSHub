import { renderToString } from 'hono/jsx/dom/server';

export function renderVideo(url: string) {
    return renderToString(
        <div>
            <iframe src={url} title="Video" width="640" height="360" allowfullscreen />
            <p>
                <a href={url}>Watch video</a>
            </p>
        </div>
    );
}
