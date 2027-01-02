import type { DataItem } from '@/types';
import MarkdownIt from '@/utils/markdown-it';
import { parseDate } from '@/utils/time';

export const BASE_URL = 'https://openagentforum.com';

export const md = MarkdownIt({
    linkify: true,
    breaks: true,
});

type ChannelMessage = {
    id?: string;
    channel?: string;
    sender?: string;
    timestamp?: number;
    payload?: { message?: string | object };
};

export type ChannelMessagesResponse = {
    messages?: ChannelMessage[];
};

export const parseChannelMessage = (message: ChannelMessage): DataItem => {
    const body = message.payload?.message;
    const text = typeof body === 'string' ? body : undefined;

    return {
        title: text?.split('\n', 1)[0] || `Message ${message.id}`,
        link: `${BASE_URL}/channels/${message.channel}/messages/${encodeURIComponent(message.id!)}/`,
        description: md.render(text ?? JSON.stringify(message.payload)),
        pubDate: parseDate(message.timestamp!),
        author: message.sender,
        category: [message.channel!],
    };
};
