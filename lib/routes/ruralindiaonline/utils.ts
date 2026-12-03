export const rootUrl = 'https://ruralindiaonline.org';
export const apiUrl = `${rootUrl}/api-proxy/api`;
const mediaRootUrl = 'https://production.ruralindiaonline.org';

export interface Media {
    data: {
        attributes: {
            url: string;
            alternativeText?: string | null;
            mime?: string;
            size?: number;
        };
    } | null;
}

export interface Relation<T> {
    data: Array<{ attributes: T }>;
}

export const getMediaUrl = (media?: Media | null) => {
    const url = media?.data?.attributes.url;
    return url ? new URL(url, mediaRootUrl).href : undefined;
};

export const getYouTubeId = (url?: string | null) => {
    if (!url) {
        return;
    }
    const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/);
    return match?.[1];
};

// A Strapi query tree such as `populate` or `filters`
export type StrapiQuery = string | number | boolean | StrapiQuery[] | { [key: string]: StrapiQuery };

// Flatten a nested object into Strapi's bracket notation, e.g. populate[Cover_image][fields][0]=url
export const flatten = (value: StrapiQuery, prefix: string, query: Record<string, string>) => {
    if (typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            flatten(child, `${prefix}[${key}]`, query);
        }
    } else {
        query[prefix] = String(value);
    }
    return query;
};
