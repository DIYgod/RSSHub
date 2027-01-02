import sanitize from 'sanitize-html';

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

export const hasFlashContent = (item: FlashItem) => item.type !== 1 && Boolean(item.data?.content || item.data?.vip_title);

export const parseFlashItem = (item: FlashItem, guidPrefix: string) => {
    const content = item.data?.content ?? '';
    const bracketTitle = item.data?.title ? undefined : /^(?:<[^>]+>)*【(.*?)】/.exec(content)?.[1];
    const title = item.data?.title || bracketTitle || item.data?.vip_title || sanitize(content.replaceAll(/<br\s*\/?>/gi, ' '), { allowedTags: [], allowedAttributes: {} }).trim();
    const body = bracketTitle ? sanitize(content.replace(/【.*?】/, ''), { allowedTags: false, allowedAttributes: false, allowVulnerableTags: true, exclusiveFilter: (frame) => frame.tag !== 'br' && !frame.text }) : content;

    return {
        title,
        description: renderDescription(body || title, item.data?.pic),
        link: item.data?.link || `https://flash.jin10.com/detail/${item.id}`,
        pubDate: parseDate(item.time, 8),
        guid: `${guidPrefix}:${item.id}`,
    };
};
