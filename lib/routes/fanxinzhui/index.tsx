import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { compareDates, parseDate } from '@/utils/time';

import type { ApiEpisodeItem, ApiResource, DownloadLinkEntity } from './utils';
import { DownloadList, getPosterUrl, getResourceCategories, normalizeMultilineText, parseEpisodeDownloads, ROOT_URL } from './utils';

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

function renderLatestDescription(poster: string | undefined, alt: string, remark: string, intro: string, downloads: DownloadLinkEntity[]): string {
    const introParagraphs = intro ? intro.split('\n') : [];

    return renderToString(
        <>
            {poster ? (
                <figure>
                    <img src={poster} alt={alt} />
                </figure>
            ) : null}
            {remark ? <p>{remark}</p> : null}
            {introParagraphs.map((paragraph, index) => (
                <p key={`intro-${index}`}>{paragraph}</p>
            ))}
            {downloads.length > 0 ? <DownloadList entities={downloads} /> : null}
        </>
    );
}

async function handler(ctx: Context): Promise<Data> {
    const limit = getRouteLimit(ctx, 30);
    const currentUrl = new URL('lastest', ROOT_URL).href;
    const apiUrl = new URL('api/v1/latest', ROOT_URL).href;

    const response = await ofetch<LatestResponse>(apiUrl, {
        query: {
            page_size: Math.min(Math.max(30, limit), 100),
        },
    });

    let items: DataItem[] = (response.items ?? [])
        .filter((entry): entry is LatestEpisodeItem & { resource: ApiResource } => Boolean(entry.resource) && !entry.resource?.is_hidden)
        .map((entry) => {
            const { resource } = entry;
            const season = entry.season_episode?.trim() || '';
            const name = resource.cnname?.trim() || resource.enname?.trim() || '';
            const title = [season, name].filter(Boolean).join(' ') || entry.item_name?.trim() || '';
            const link = new URL(`rr/${entry.resource_id}`, ROOT_URL).href;

            const authorParts = [resource.director, resource.writer, resource.actor].map((part) => part?.trim()).filter(Boolean);
            const author = authorParts.length > 0 ? authorParts.join('/') : undefined;
            const categories = getResourceCategories(resource);

            const poster = getPosterUrl(resource);
            const remark = resource.remark?.trim() || '';
            const intro = normalizeMultilineText(resource.intro);
            const downloads = parseEpisodeDownloads(entry.downloads, resource.close_resource);
            const description = renderLatestDescription(poster, name, remark, intro, downloads);

            const itemData: DataItem = {
                title,
                link,
                guid: `${link}#${season || entry.id}`,
            };

            const pubDate = entry.created_at ? parseDate(entry.created_at) : undefined;
            if (pubDate) {
                itemData.pubDate = pubDate;
            }

            if (author) {
                itemData.author = author;
            }

            if (categories.length > 0) {
                itemData.category = categories;
            }

            if (description) {
                itemData.description = description;
            }

            return itemData;
        })
        .filter((item) => item.title);

    if (ctx.req.query('sorted') !== 'false') {
        items = items.toSorted((a, b) => compareDates(b.pubDate, a.pubDate));
    }
    items = items.slice(0, limit);

    return {
        item: items,
        title: '最近更新 - 追新番',
        link: currentUrl,
        description: '追新番提供最新日剧、日影资讯与高清字幕资源索引，支持磁力、电驴与网盘快捷获取。',
        language: 'zh',
        image: new URL('logo.png', ROOT_URL).href,
        author: '追新番',
    };
}
