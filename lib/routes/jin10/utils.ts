import { load } from 'cheerio';

import { parseDate } from '@/utils/time';

import { renderDescription } from './templates/description';

interface FlashItem {
    id: string;
    time: string;
    type: number;
    important?: number;
    data?: {
        content?: string;
        link?: string;
        pic?: string;
        title?: string;
        vip_title?: string;
    };
}

interface FlashResponse {
    data?: FlashItem[];
}

const rLeadingTitle = /^((?:<[^>]+>)*)【(.*?)】/;
const rBrTag = /<br\s*\/?>/gi;
const rTrailingOpenTag = /<([a-z][a-z0-9]*)(?:\s[^>]*)?>\s*$/i;
const rLeadingCloseTag = /^\s*<\/([a-z][a-z0-9]*)>\s*/i;

const stripHtml = (html: string) => {
    const trimmed = html.trim();
    if (!trimmed || (!trimmed.includes('<') && !trimmed.includes('&'))) {
        return trimmed;
    }
    return load(trimmed.replaceAll(rBrTag, ' '), null, false).text().trim();
};

const stripLeadingBracket = (html: string, prefixTags: string, matchedLength: number) => {
    let prefix = prefixTags;
    let rest = html.slice(matchedLength);

    // Peel matching empty wrapper tags (e.g. <b></b> or <p><b></b></p>) left by removing 【...】.
    while (prefix) {
        const openMatch = prefix.match(rTrailingOpenTag);
        const closeMatch = rest.match(rLeadingCloseTag);
        if (!openMatch || !closeMatch || openMatch[1].toLowerCase() !== closeMatch[1].toLowerCase()) {
            break;
        }
        prefix = prefix.slice(0, openMatch.index);
        rest = rest.slice(closeMatch[0].length);
    }

    return prefix + rest;
};

export const extractFlashData = (response: FlashResponse): FlashItem[] => {
    if (!Array.isArray(response?.data)) {
        throw new TypeError('Jin10 API returned an unexpected response');
    }
    return response.data;
};

export const hasFlashContent = (item: FlashItem) => item.type !== 1 && Boolean(stripHtml(item.data?.content ?? '') || item.data?.pic || stripHtml(item.data?.title ?? '') || stripHtml(item.data?.vip_title ?? ''));

export const parseFlashItem = (item: FlashItem, guidPrefix: string) => {
    const data = item.data ?? {};
    const rawContent = data.content ?? '';
    let content = rawContent;

    const dedicatedTitle = stripHtml(data.title ?? '');
    const titleMatch = rawContent.match(rLeadingTitle);
    const bracketTitle = titleMatch ? stripHtml(titleMatch[2]) : '';
    const vipTitle = stripHtml(data.vip_title ?? '');

    let title: string;
    let hasBodyText: boolean;

    if (dedicatedTitle) {
        title = dedicatedTitle;
        if (titleMatch && bracketTitle === dedicatedTitle) {
            content = stripLeadingBracket(rawContent, titleMatch[1], titleMatch[0].length);
        }
        hasBodyText = Boolean(stripHtml(content));
    } else if (bracketTitle) {
        title = bracketTitle;
        content = stripLeadingBracket(rawContent, titleMatch![1], titleMatch![0].length);
        hasBodyText = Boolean(stripHtml(content));
    } else if (vipTitle) {
        title = vipTitle;
        hasBodyText = Boolean(stripHtml(content));
    } else {
        const plainContent = stripHtml(rawContent);
        title = plainContent;
        hasBodyText = Boolean(plainContent);
    }

    if (!title && data.pic) {
        title = '[图片]';
    }

    const descriptionContent = hasBodyText ? content : data.pic ? '' : title;

    return {
        title,
        description: renderDescription(descriptionContent, data.pic),
        link: data.link || `https://flash.jin10.com/detail/${item.id}`,
        pubDate: parseDate(item.time, 8),
        guid: `${guidPrefix}:${item.id}`,
    };
};
