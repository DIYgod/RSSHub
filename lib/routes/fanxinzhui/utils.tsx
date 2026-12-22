import { renderToString } from 'hono/jsx/dom/server';

export const ROOT_URL = 'https://www.fanxinzhui.com';

interface ApiDownloadWay {
    id: number;
    code: string;
    name: string;
    sort_order: number;
    is_enabled: boolean;
}

interface ApiDownload {
    id: number;
    item_id: number;
    way_id: number;
    address: string;
    password: string;
    way?: ApiDownloadWay;
}

interface ApiPosterThumbs {
    original?: string;
    b?: string;
    m?: string;
    s?: string;
}

export interface ApiResource {
    id: number;
    channel?: string;
    season?: string;
    categories?: string[];
    cnname?: string;
    enname?: string;
    alias?: string;
    poster?: string;
    poster_thumbs?: ApiPosterThumbs;
    release_year?: string;
    release_day?: string;
    director?: string;
    writer?: string;
    actor?: string;
    remark?: string;
    intro?: string;
    close_resource?: boolean;
    is_hidden?: boolean;
    item_updated_at?: string;
    created_at?: string;
    updated_at?: string;
}

export interface ApiEpisodeItem {
    id: number;
    resource_id: number;
    season?: string;
    episode?: string;
    item_name?: string;
    season_episode?: string;
    created_at?: string;
    updated_at?: string;
    downloads?: ApiDownload[];
}

/**
 * Resource type resolved from a download link
 */
interface ResolvedLinkType {
    /** Display name of the resource type (magnet, ed2k, a specific cloud drive, or the generic cloud drive fallback) */
    label: string;
    /** Link protocol category */
    type: 'magnet' | 'ed2k' | 'pan';
}

/**
 * A parsed download link
 */
export interface DownloadLinkEntity {
    /** Display name of the resource type */
    label: string;
    /** Download URL */
    href: string;
    /** Extraction password (empty string when there is none) */
    password: string;
    /** Link protocol category */
    type: 'magnet' | 'ed2k' | 'pan';
}

/**
 * Identify the resource type and cloud drive name from the link protocol and hostname.
 * Only allow magnet, ed2k, http, and https schemes, and inspect the actual URL instead of trusting the API way code.
 */
function resolveDownloadLink(href: string): ResolvedLinkType | null {
    const lowerHref = href.toLowerCase();

    if (lowerHref.startsWith('magnet:?')) {
        return { label: '磁力', type: 'magnet' };
    }

    if (lowerHref.startsWith('ed2k://')) {
        return { label: 'ed2k', type: 'ed2k' };
    }

    try {
        const url = new URL(href);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            return null;
        }

        const hostname = url.hostname.toLowerCase();

        if (hostname === 'baidu.com' || hostname.endsWith('.baidu.com')) {
            return { label: '百度网盘', type: 'pan' };
        }
        if (hostname === 'xunlei.com' || hostname.endsWith('.xunlei.com')) {
            return { label: '迅雷云盘', type: 'pan' };
        }
        if (hostname === 'weiyun.com' || hostname.endsWith('.weiyun.com')) {
            return { label: '腾讯微云', type: 'pan' };
        }

        return { label: '网盘', type: 'pan' };
    } catch {
        return null;
    }
}

/**
 * Filter out closed, disabled, empty, or unsafe download records and resolve each valid link
 */
export function parseEpisodeDownloads(downloads: ApiDownload[] | undefined, closeResource?: boolean): DownloadLinkEntity[] {
    if (closeResource || !downloads?.length) {
        return [];
    }

    const entities: DownloadLinkEntity[] = [];

    for (const download of downloads) {
        if (download.way?.is_enabled === false) {
            continue;
        }

        const href = download.address?.trim() || '';
        if (!href) {
            continue;
        }

        const resolved = resolveDownloadLink(href);
        if (!resolved) {
            continue;
        }

        entities.push({
            label: resolved.label,
            href,
            password: download.password?.trim() || '',
            type: resolved.type,
        });
    }

    return entities;
}

/**
 * Normalize line breaks and strip blank lines from plain text
 */
export function normalizeMultilineText(text: string | undefined): string {
    if (!text) {
        return '';
    }

    return text
        .replaceAll('\r\n', '\n')
        .replaceAll('\r', '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
}

/**
 * Resolve the highest-resolution poster URL from a resource object
 */
export function getPosterUrl(resource: ApiResource): string | undefined {
    const poster = resource.poster_thumbs?.original?.trim() || resource.poster?.trim();
    return poster || undefined;
}

/**
 * Normalize resource category tags
 */
export function getResourceCategories(resource: ApiResource): string[] {
    return (resource.categories ?? []).map((category) => category.trim()).filter(Boolean);
}

/**
 * Download list JSX element shared across routes
 */
export function DownloadList({ entities }: { entities: DownloadLinkEntity[] }) {
    return (
        <ul>
            {entities.map((entity, index) => (
                <li key={`${entity.href}-${index}`}>
                    {entity.label}：<a href={entity.href}>{entity.href}</a>
                    {entity.password ? (
                        <>
                            {' '}
                            密码：<code>{entity.password}</code>
                        </>
                    ) : null}
                </li>
            ))}
        </ul>
    );
}

/**
 * Render the download links as "label: link" list items, adding the password when there is one
 */
export function renderDownloadList(entities: DownloadLinkEntity[]): string {
    return renderToString(<DownloadList entities={entities} />);
}
