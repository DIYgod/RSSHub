import { renderToString } from 'hono/jsx/dom/server';

export const renderMediaFallbackDescription = (summary: string, image: string | undefined, videoUrl: string | undefined): string =>
    renderToString(
        <>
            <figure>
                <img src={image} alt="" />
            </figure>
            <p>{summary}</p>
            {videoUrl && (
                <p>
                    <a href={videoUrl}>Watch video</a>
                </p>
            )}
        </>
    );
