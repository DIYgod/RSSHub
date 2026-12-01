import type { Cheerio, CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Element } from 'domhandler';
import type { Context } from 'hono';
import { renderToString } from 'hono/jsx/dom/server';

import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';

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
interface DownloadLinkEntity {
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
 * Identify the resource type and cloud drive name from the link protocol and hostname
 * @param href Download URL
 * @returns Display name and protocol category
 */
function resolveDownloadLink(href: string): ResolvedLinkType {
    if (/^magnet:\?/i.test(href)) {
        return { label: '磁力', type: 'magnet' };
    }

    if (/^ed2k:\/\//i.test(href)) {
        return { label: 'ed2k', type: 'ed2k' };
    }

    try {
        const hostname = new URL(href).hostname.toLowerCase();

        if (hostname === 'baidu.com' || hostname.endsWith('.baidu.com')) {
            return { label: '百度网盘', type: 'pan' };
        }
        if (hostname === 'xunlei.com' || hostname.endsWith('.xunlei.com')) {
            return { label: '迅雷云盘', type: 'pan' };
        }
        if (hostname === 'weiyun.com' || hostname.endsWith('.weiyun.com')) {
            return { label: '腾讯微云', type: 'pan' };
        }
    } catch {
        // Links that are not valid URLs fall back to the generic cloud drive type
    }

    return { label: '网盘', type: 'pan' };
}

/**
 * Render the download links as "label: link" list items, adding the password when there is one
 * @param entities Parsed download links
 * @returns Item description HTML
 */
function renderDownloadList(entities: DownloadLinkEntity[]): string {
    return renderToString(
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

/**
 * Turn <br> tags into line breaks and return normalized plain text. Changes the element in place.
 * @param $element Element to read
 * @returns Cleaned plain text
 */
function extractCleanText($element: Cheerio<Element>): string {
    $element.find('br').replaceWith('\n');
    return $element
        .text()
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
}

/**
 * Parse the drama title, cover image and channel description, with fallbacks
 * @param $ Cheerio instance of the page
 * @param id Drama ID
 * @returns Metadata shared by the whole drama
 */
function extractDramaMetadata($: CheerioAPI, id: string): DramaMetadataEntity {
    // 1. Title
    const title =
        $('.resource_title h2').first().text().trim() ||
        $('title')
            .text()
            .replace(/[_-]\s*追新番.*$/, '')
            .trim() ||
        `追新番 ${id}`;

    // 2. Cover image
    const image = $('.resource_content .image img').first().attr('src')?.trim();

    // 3. Update status remark
    const remark = $('.resource_title .remark').first().text().trim();

    // 4. Basic info (li items first, falling back to p paragraphs)
    const $infoNodes = $('.resource_content .info li').length ? $('.resource_content .info li') : $('.resource_content .info p');
    const infoLines = $infoNodes
        .toArray()
        .map((node) => $(node).text().replaceAll(/\s+/g, ' ').trim())
        .filter(Boolean);

    // 5. Synopsis (fallbacks: .intro_text -> .resource_intro -> meta description)
    let intro = extractCleanText($('.resource_intro .intro_text').first());

    if (!intro && $('.resource_intro').length) {
        const $resourceIntro = $('.resource_intro').first();
        $resourceIntro.find('.intro_title').remove();
        intro = extractCleanText($resourceIntro);
    }

    if (!intro) {
        intro = $('meta[name="description"]').attr('content')?.trim() || $('meta[property="og:description"]').attr('content')?.trim() || '';
    }

    // 6. Join into a plain-text channel description, with a final fallback when everything is missing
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
 * Fetch the drama detail page and parse each episode's download links by link protocol and hostname
 */
async function handler(ctx: Context): Promise<Data> {
    const { id } = ctx.req.param();
    const baseUrl = 'https://www.fanxinzhui.com';
    const currentUrl = `${baseUrl}/rr/${id}`;

    // Fetch the drama detail page
    const response = await ofetch(currentUrl);
    const $ = load(response);

    // Parse the title, cover image and channel description
    const metadata = extractDramaMetadata($, id);

    // Each episode in the resource list
    const items: DataItem[] = $('ul.item_list > li')
        .toArray()
        .map((elem) => {
            const $item = $(elem);

            // Season and episode number (e.g. S25E06) and the full episode file name
            const season = $item.find('span.season').first().text().trim();
            const episodeName = $item.find('span.item').first().text().trim();
            const episodeTitle = episodeName || season;

            if (!episodeTitle) {
                return null;
            }

            // Parse every download link of this episode by link protocol and hostname
            const downloadEntities: DownloadLinkEntity[] = [];
            let realMagnetLink = '';

            $item.find('p.way > span').each((_, spanElem) => {
                const $span = $(spanElem);
                const $anchor = $span.find('a:not(.password)').first();
                const href = $anchor.attr('href')?.trim() || '';

                if (!href || /^javascript:/i.test(href)) {
                    return;
                }

                const resolved = resolveDownloadLink(href);
                const password = $span.find('a.password, .password').first().text().trim();

                if (resolved.type === 'magnet' && !realMagnetLink) {
                    realMagnetLink = href;
                }

                downloadEntities.push({
                    label: resolved.label,
                    href,
                    password,
                    type: resolved.type,
                });
            });

            // Build the GUID from page URL + episode number + file name so it stays stable and unique when one episode has several qualities
            const guidSuffix = season ? `${season}-${episodeTitle}` : episodeTitle;

            const itemData: DataItem = {
                title: episodeTitle,
                link: currentUrl,
                guid: `${currentUrl}#${guidSuffix}`,
            };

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
