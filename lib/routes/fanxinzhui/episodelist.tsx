import type { Context } from 'hono';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import type { ApiEpisodeItem, ApiResource } from './utils';
import { getPosterUrl, getResourceCategories, normalizeMultilineText, parseEpisodeDownloads, renderDownloadList, ROOT_URL } from './utils';

interface ResourceSeasonGroup {
    season: string;
    label: string;
    items?: ApiEpisodeItem[];
}

interface ResourceDetailResponse {
    resource?: ApiResource;
    seasons?: ResourceSeasonGroup[];
}

/**
 * Metadata shared by the whole drama
 */
interface DramaMetadataEntity {
    /** Drama title */
    title: string;
    /** Cover image URL */
    image?: string;
    /** Plain-text channel description */
    description: string;
}

/**
 * Build the drama title, cover image and channel description from the API resource object
 */
function buildDramaMetadata(resource: ApiResource, id: string): DramaMetadataEntity {
    const title = resource.cnname?.trim() || resource.enname?.trim() || `追新番 ${id}`;
    const image = getPosterUrl(resource);
    const remark = resource.remark?.trim() || '';

    const infoLines: string[] = [];
    const enname = resource.enname?.trim();
    if (enname) {
        infoLines.push(`英文名：${enname}`);
    }

    const categories = getResourceCategories(resource);
    if (categories.length > 0) {
        infoLines.push(`类型：${categories.join('/')}`);
    }

    const releaseYear = resource.release_year?.trim();
    const releaseDay = resource.release_day?.trim();
    const releaseDate = [releaseYear, releaseDay].filter(Boolean).join('-');
    if (releaseDate) {
        infoLines.push(`首播日期：${releaseDate}`);
    }

    const director = resource.director?.trim();
    if (director) {
        infoLines.push(`导演：${director}`);
    }

    const writer = resource.writer?.trim();
    if (writer) {
        infoLines.push(`编剧：${writer}`);
    }

    const actor = resource.actor?.trim();
    if (actor) {
        infoLines.push(`主演：${actor}`);
    }

    const intro = normalizeMultilineText(resource.intro);

    const sections: string[] = [];
    if (remark) {
        sections.push(`状态：${remark}`);
    }
    if (infoLines.length > 0) {
        sections.push(infoLines.join('\n'));
    }
    if (intro) {
        sections.push(`剧情简介：\n${intro}`);
    }

    const description = sections.length > 0 ? sections.join('\n\n') : `${title} - 追新番剧集更新列表`;

    return {
        title,
        image,
        description,
    };
}

export const route: Route = {
    path: '/episodelist/:id',
    categories: ['multimedia'],
    example: '/fanxinzhui/episodelist/2698',
    parameters: {
        id: '剧集 ID，可在剧集详情页 URL 中获取（例如 https://www.fanxinzhui.com/rr/2698 中的 2698）',
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: true,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['www.fanxinzhui.com/rr/:id'],
            target: '/episodelist/:id',
        },
    ],
    name: '剧集更新列表',
    maintainers: ['dq19871123'],
    handler,
};

/**
 * Fetch the drama detail API and parse each episode's download links by link protocol and hostname
 */
async function handler(ctx: Context): Promise<Data> {
    const { id } = ctx.req.param();
    const currentUrl = `${ROOT_URL}/rr/${id}`;
    const apiUrl = `${ROOT_URL}/api/v1/resources/${id}`;

    // Ignore the unrelated `related` recommendations returned alongside the target drama
    const response = await ofetch<ResourceDetailResponse>(apiUrl);
    const resource = response.resource ?? { id: Number(id) };

    const metadata = buildDramaMetadata(resource, id);
    const categories = getResourceCategories(resource);

    const episodeItems = (response.seasons ?? []).flatMap((seasonGroup) => seasonGroup.items ?? []);

    const items: DataItem[] = episodeItems
        .map((episode) => {
            const season = episode.season_episode?.trim() || '';
            const episodeName = episode.item_name?.trim() || '';
            const episodeTitle = episodeName || season;

            if (!episodeTitle) {
                return null;
            }

            const downloadEntities = parseEpisodeDownloads(episode.downloads, resource.close_resource);
            const realMagnetLink = downloadEntities.find((entity) => entity.type === 'magnet')?.href || '';

            // Build the GUID from page URL + episode number + file name so it stays stable and unique when one episode has several qualities
            const guidSuffix = season ? `${season}-${episodeTitle}` : episodeTitle;

            const itemData: DataItem = {
                title: episodeTitle,
                link: currentUrl,
                guid: `${currentUrl}#${guidSuffix}`,
            };

            const pubDate = episode.created_at ? parseDate(episode.created_at) : undefined;
            if (pubDate) {
                itemData.pubDate = pubDate;
            }

            const updated = episode.updated_at ? parseDate(episode.updated_at) : undefined;
            if (updated) {
                itemData.updated = updated;
            }

            if (categories.length > 0) {
                itemData.category = categories;
            }

            if (downloadEntities.length > 0) {
                itemData.description = renderDownloadList(downloadEntities);
            }

            // Add a BT enclosure only when there is a real magnet:? link
            if (realMagnetLink) {
                itemData.enclosure_url = realMagnetLink;
                itemData.enclosure_type = 'application/x-bittorrent';
            }

            return itemData;
        })
        .filter((item): item is DataItem => item !== null);

    return {
        title: `${metadata.title} - 追新番`,
        link: currentUrl,
        description: metadata.description,
        image: metadata.image,
        language: 'zh-CN' as const,
        item: items,
    };
}
