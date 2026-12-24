import { raw } from 'hono/html';
import { renderToString } from 'hono/jsx/dom/server';

type ProductImage = {
    urlBig?: string;
    description?: string;
};

type WorkData = {
    description?: string;
    productImages?: ProductImage[];
};

/**
 * Drops the scaling only: the rest of the query is the signature, without it the image is a 403.
 */
export const normalizeUrl = (url: string) => {
    const image = new URL(url);
    image.searchParams.delete('x-oss-process');
    return image.href;
};

export const renderWork = (data: WorkData): string =>
    renderToString(
        <>
            {data.description ? <>{raw(data.description)}</> : null}
            {data.productImages?.map((image) => (
                <>
                    {image.urlBig ? <img src={normalizeUrl(image.urlBig)} /> : null}
                    {image.description ? <>{raw(image.description)}</> : null}
                </>
            ))}
        </>
    );
