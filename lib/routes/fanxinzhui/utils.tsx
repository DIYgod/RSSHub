export const ROOT_URL = 'https://www.fanxinzhui.com';

interface ApiDownload {
    id: number;
    item_id: number;
    way_id: number;
    address: string;
    password: string;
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
    poster_thumbs?: ApiPosterThumbs;
    release_year?: string;
    release_day?: string;
    director?: string;
    writer?: string;
    actor?: string;
    remark?: string;
    intro?: string;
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
 * A parsed download link
 */
export interface DownloadLinkEntity {
    /** Display name of the resource type */
    label: string;
    /** Download URL */
    href: string;
    /** Extraction password (empty string when there is none) */
    password: string;
}

export function parseEpisodeDownloads(downloads: ApiDownload[] | undefined): DownloadLinkEntity[] {
    return (downloads ?? []).flatMap((download) => {
        const href = download.address?.trim();
        const password = download.password?.trim();
        if (href.startsWith('magnet:?')) {
            return { label: '磁力', href, password };
        }
        if (href.startsWith('ed2k://')) {
            return { label: 'ed2k', href, password };
        }
        // Addresses are typed by hand, a few are not a URL
        const url = URL.parse(href);
        if (!url) {
            return [];
        }
        const label = { 'baidu.com': '百度网盘', 'xunlei.com': '迅雷云盘', 'weiyun.com': '腾讯微云' }[url.hostname.split('.').slice(-2).join('.')] ?? '网盘';
        return { label, href, password };
    });
}

/**
 * Normalize line breaks and strip blank lines from plain text
 */
export function normalizeMultilineText(text: string): string {
    return text
        .split(/[\r\n]/)
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
}

/**
 * Download list JSX element shared across routes
 */
export function DownloadList({ entities }: { entities: DownloadLinkEntity[] }) {
    return (
        <ul>
            {entities.map((entity) => (
                <li>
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
