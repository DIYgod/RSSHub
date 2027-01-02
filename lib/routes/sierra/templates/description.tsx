import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

export const renderVideo = (video: { desktop: string; mobile?: string }, caption?: string) =>
    renderToString(
        <>
            {video.mobile ? (
                <video controls preload="metadata">
                    <source src={video.desktop} type={video.desktop.endsWith('.webm') ? 'video/webm' : 'video/mp4'} />
                    <source src={video.mobile} type={video.mobile.endsWith('.webm') ? 'video/webm' : 'video/mp4'} />
                </video>
            ) : (
                <video src={video.desktop} controls preload="metadata" />
            )}
            <p>
                <a href={video.desktop}>Watch the video</a>
            </p>
            {caption && <figcaption>{raw(caption)}</figcaption>}
        </>
    );

export const renderInteractiveNotice = (link: string, title: string) =>
    renderToString(
        <p>
            <a href={link}>{`Interactive diagram on Sierra: ${title}`}</a>
        </p>
    );

export const renderEmbed = (src: string, title: string) =>
    renderToString(
        <>
            <iframe src={src} title={title} width={640} height={360} allow="autoplay; fullscreen" allowFullscreen />
            <p>
                <a href={src.split('?', 1)[0]}>Watch the video</a>
            </p>
        </>
    );
