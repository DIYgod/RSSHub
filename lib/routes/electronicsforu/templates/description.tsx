import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

interface DescriptionProps {
    image?: string;
    imageAlt?: string;
    video?: string;
    body: string;
    premiumLink?: string;
}

export const renderDescription = ({ image, imageAlt, video, body, premiumLink }: DescriptionProps): string =>
    renderToString(
        <>
            {image && (
                <figure>
                    <img src={image} alt={imageAlt ?? ''} />
                </figure>
            )}
            {video && <iframe src={video} width="640" height="360" frameborder="0" allowfullscreen></iframe>}
            {body && raw(body)}
            {premiumLink && (
                <p>
                    <em>
                        The rest of this EFY++ article is available to registered users on <a href={premiumLink}>Electronics For You</a>.
                    </em>
                </p>
            )}
        </>
    );
