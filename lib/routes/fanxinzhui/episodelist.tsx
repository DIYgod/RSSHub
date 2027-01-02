import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import type { ApiEpisodeItem, ApiResource } from './utils';
import { DownloadList, normalizeMultilineText, parseEpisodeDownloads, ROOT_URL } from './utils';

interface ResourceSeasonGroup {
    season: string;
    label: string;
    items?: ApiEpisodeItem[];
}

interface ResourceDetailResponse {
    resource?: ApiResource;
    seasons?: ResourceSeasonGroup[];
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

    // Ignore the unrelated `related` recommendations returned alongside the target drama
    const response = await ofetch<ResourceDetailResponse>(`${ROOT_URL}/api/v1/resources/${id}`);
    const resource = response.resource!;
    const title = resource.cnname;
    const remark = resource.remark?.trim();
    const categories = resource.categories ?? [];
    const director = resource.director?.trim();
    const writer = resource.writer?.trim();
    const actor = resource.actor?.trim();
    const intro = normalizeMultilineText(resource.intro!);

    const items: DataItem[] = (response.seasons ?? [])
        .flatMap((seasonGroup) => seasonGroup.items ?? [])
        .map((episode) => {
            const episodeTitle = episode.item_name?.trim();
            const downloadEntities = parseEpisodeDownloads(episode.downloads);
            const realMagnetLink = downloadEntities.find((entity) => entity.href.startsWith('magnet:?'))?.href;

            return {
                title: episodeTitle!,
                link: currentUrl,
                // Build the GUID from page URL + episode number + file name so it stays stable and unique when one episode has several qualities
                guid: `${currentUrl}#${episode.season_episode}-${episodeTitle}`,
                pubDate: parseDate(episode.created_at!),
                updated: parseDate(episode.updated_at!),
                category: categories.length > 0 ? categories : undefined,
                description: downloadEntities.length > 0 ? renderToString(<DownloadList entities={downloadEntities} />) : undefined,
                // Add a BT enclosure only when there is a real magnet:? link
                enclosure_url: realMagnetLink,
                enclosure_type: realMagnetLink && 'application/x-bittorrent',
            };
        });

    return {
        title: `${title} - 追新番`,
        link: currentUrl,
        description: [
            remark && `状态：${remark}`,
            [
                `英文名：${resource.enname}`,
                categories.length > 0 && `类型：${categories.join('/')}`,
                `首播日期：${[resource.release_year, resource.release_day].join('-')}`,
                director && `导演：${director}`,
                writer && `编剧：${writer}`,
                actor && `主演：${actor}`,
            ]
                .filter(Boolean)
                .join('\n'),
            intro && `剧情简介：\n${intro}`,
        ]
            .filter(Boolean)
            .join('\n\n'),
        image: resource.poster_thumbs?.original,
        language: 'zh-CN' as const,
        item: items,
    };
}
