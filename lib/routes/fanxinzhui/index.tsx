import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { ApiEpisodeItem, ApiResource } from './utils';
import { DownloadList, normalizeMultilineText, parseEpisodeDownloads, ROOT_URL } from './utils';

interface LatestEpisodeItem extends ApiEpisodeItem {
    resource?: ApiResource;
}

interface LatestResponse {
    items?: LatestEpisodeItem[];
    total?: number;
    page?: number;
    page_size?: number;
}

export const route: Route = {
    path: '/',
    name: '最近更新',
    url: 'fanxinzhui.com/lastest',
    maintainers: ['nczitzk'],
    handler,
    example: '/fanxinzhui',
    categories: ['multimedia'],

    radar: [
        {
            source: ['fanxinzhui.com/lastest'],
            target: '/',
        },
    ],
};

async function handler(ctx: Context): Promise<Data> {
    const response = await ofetch<LatestResponse>(`${ROOT_URL}/api/v1/latest`, {
        query: {
            page_size: Math.min(getRouteLimit(ctx, 30), 100),
        },
    });

    const items: DataItem[] = (response.items ?? []).map((entry) => {
        const resource = entry.resource!;
        const name = resource.cnname;
        const link = `${ROOT_URL}/rr/${entry.resource_id}`;
        const categories = resource.categories ?? [];
        const remark = resource.remark?.trim();
        const intro = normalizeMultilineText(resource.intro!);
        const downloads = parseEpisodeDownloads(entry.downloads);

        return {
            title: `${entry.season_episode} ${name}`,
            link,
            guid: `${link}#${entry.season_episode}`,
            pubDate: parseDate(entry.created_at!),
            author: [resource.director, resource.writer, resource.actor]
                .map((part) => part?.trim())
                .filter(Boolean)
                .join('/'),
            category: categories.length > 0 ? categories : undefined,
            description: renderToString(
                <>
                    <figure>
                        <img src={resource.poster_thumbs?.original} alt={name} />
                    </figure>
                    {remark ? <p>{remark}</p> : null}
                    {intro ? intro.split('\n').map((paragraph) => <p>{paragraph}</p>) : null}
                    {downloads.length > 0 ? <DownloadList entities={downloads} /> : null}
                </>
            ),
        };
    });

    return {
        item: items,
        title: '最近更新 - 追新番',
        link: `${ROOT_URL}/lastest`,
        description: '追新番提供最新日剧、日影资讯与高清字幕资源索引，支持磁力、电驴与网盘快捷获取。',
        language: 'zh',
        image: `${ROOT_URL}/logo.png`,
        author: '追新番',
    };
}
