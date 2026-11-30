import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

type DescriptionData = {
    head: {
        og_image?: Array<{ url: string }>;
    };
    rendered: string;
    video?: {
        src: string;
        poster?: string;
    };
};

export const renderDescription = ({ head, rendered, video }: DescriptionData): string =>
    renderToString(
        <>
            {video ? <video controls preload="none" poster={video.poster} src={video.src} /> : null}
            {!video && head.og_image?.length ? head.og_image.map((img) => <img src={img.url.split('?', 1)[0]} />) : null}
            {video || head.og_image?.length ? <br /> : null}
            {raw(rendered)}
        </>
    );
