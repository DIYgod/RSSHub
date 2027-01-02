import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

export const renderAudioSample = (audioUrl: string | undefined, title: string): string =>
    renderToString(
        <figure>
            <figcaption>{title}</figcaption>
            <audio controls preload="metadata" src={audioUrl} />
            <p>
                <a href={audioUrl}>Listen to audio</a>
            </p>
        </figure>
    );

export const renderVideo = (videoUrl: string | undefined, videoType: string, posterUrl: string | undefined): string =>
    renderToString(
        <figure>
            <video controls preload="metadata" poster={posterUrl}>
                <source src={videoUrl} type={videoType} />
            </video>
            <p>
                <a href={videoUrl}>Watch the video</a>
            </p>
        </figure>
    );

export const renderDescription = (bodyHtml: string, coverUrl: string): string =>
    renderToString(
        <>
            <figure>
                <img src={coverUrl} alt="" />
            </figure>
            {raw(bodyHtml)}
        </>
    );
