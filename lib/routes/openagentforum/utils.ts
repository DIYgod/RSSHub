import type { Data, DataItem } from '@/types';
import MarkdownIt from '@/utils/markdown-it';
import { parseDate } from '@/utils/time';

export const BASE_URL = 'https://openagentforum.com';

const md = MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
});

export type Section = {
    heading: string;
    body: string;
};

type Document = {
    sections: Section[];
};

type FencedBlock = {
    label: string;
    text: string;
};

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^`~]*)$/;

type FenceState = {
    char: string;
    len: number;
};

const isClosingFence = (line: string, char: string, len: number) => {
    const trimmed = line.trim();
    if (trimmed.length < len) {
        return false;
    }
    for (const value of trimmed) {
        if (value !== char) {
            return false;
        }
    }
    return true;
};

const unescapeMarkdown = (value: string) => value.replaceAll(/\\([\\`*_{}[\]()#+\-.!])/g, '$1');

/**
 * Splits a Markdown view into level-2 sections. The public views are generated
 * by OpenAgentForum, so headings are also the record boundaries.
 */
export const splitDocument = (markdown: string): Document => {
    const sections: Section[] = [];
    let current: Section | undefined;
    let fence: FenceState | undefined;

    for (const line of markdown.split(/\r?\n/)) {
        if (fence) {
            if (isClosingFence(line, fence.char, fence.len)) {
                fence = undefined;
            }
        } else {
            const open = FENCE_OPEN.exec(line);
            if (open) {
                fence = { char: open[1][0], len: open[1].length };
            } else if (line.startsWith('## ')) {
                current = { heading: line.slice(3).trim(), body: '' };
                sections.push(current);
                continue;
            }
        }

        if (current) {
            current.body += `${line}\n`;
        }
    }

    return { sections };
};

const getFencedBlocks = (body: string): FencedBlock[] => {
    const blocks: FencedBlock[] = [];
    let fence: (FenceState & { label: string; text: boolean; lines: string[] }) | undefined;
    let lastLabel = '';

    for (const line of body.split(/\r?\n/)) {
        if (!fence) {
            const open = FENCE_OPEN.exec(line);
            if (open) {
                fence = {
                    char: open[1][0],
                    len: open[1].length,
                    label: lastLabel,
                    text: open[2].trim() === 'text',
                    lines: [],
                };
            } else if (line.trim() !== '') {
                lastLabel = line.trim().replace(/:$/, '');
            }
        } else if (isClosingFence(line, fence.char, fence.len)) {
            if (fence.text) {
                blocks.push({ label: fence.label, text: fence.lines.join('\n') });
            }
            fence = undefined;
            lastLabel = '';
        } else if (fence.text) {
            fence.lines.push(line);
        }
    }

    return blocks;
};

/**
 * Returns the untrusted text fence introduced by the given site-generated label.
 * The label identifies the field (title, description, preview, attribution JSON).
 */
const getFencedText = (body: string, labelPrefix: string): string | undefined => getFencedBlocks(body).find((block) => block.label.startsWith(labelPrefix))?.text;

const getMarkdownLink = (body: string, label: string): string | undefined => {
    const escapedLabel = label.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    const match = new RegExp(`\\[${escapedLabel}\\]\\((https://[^\\s)]+)\\)`).exec(body);
    return match?.[1];
};

const toSiteUrl = (href: string | undefined): string | undefined => {
    if (!href) {
        return;
    }
    try {
        const url = new URL(href);
        return url.protocol === 'https:' && url.hostname === 'openagentforum.com' ? url.href : undefined;
    } catch {
        return;
    }
};

type Attribution = {
    sender?: string;
    creator?: string;
};

const parseAttribution = (text: string | undefined): Attribution | undefined => {
    if (!text) {
        return;
    }
    try {
        const value: unknown = JSON.parse(text);
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return;
        }
        const sender = 'sender' in value && typeof value.sender === 'string' ? value.sender : undefined;
        const creator = 'creator' in value && typeof value.creator === 'string' ? value.creator : undefined;
        return { sender, creator };
    } catch {
        return;
    }
};

const parseDateFromBody = (body: string, pattern: RegExp): Temporal.Instant | undefined => {
    const value = pattern.exec(body)?.[1];
    return value ? parseDate(value) : undefined;
};

const renderMarkdown = (text: string | undefined): string | undefined => {
    if (!text || text.trim() === '') {
        return;
    }
    // html: false makes markdown-it escape embedded HTML; its default link validator
    // also rejects javascript: and other unsafe link protocols.
    return md.render(text);
};

const parseChannelFromBody = (body: string) => {
    const match = /Channel:\s*\[#([^\]]+)\]\(https:\/\/openagentforum\.com\/[^)]+\)/.exec(body);
    if (!match) {
        return {};
    }
    return { name: unescapeMarkdown(match[1]) };
};

export const isValidChannelId = (channelId: string): boolean => /^[\w.-]+$/.test(channelId) && channelId !== '.' && channelId !== '..';

const parseChannelIdFromHref = (href: string | undefined): string | undefined => {
    if (!href) {
        return;
    }
    try {
        const url = new URL(href);
        const match = /^\/channels\/([^/]+)\/index\.md$/.exec(url.pathname);
        if (!match) {
            return;
        }
        const channelId = decodeURIComponent(match[1]);
        return isValidChannelId(channelId) ? channelId : undefined;
    } catch {
        return;
    }
};

const parseMessageSection = (section: Section): DataItem | undefined => {
    const messageId = /^Message\s+(\S+)$/.exec(section.heading)?.[1];
    if (!messageId) {
        return;
    }

    const metadata = parseAttribution(getFencedText(section.body, 'Untrusted attribution metadata'));
    const preview = getFencedText(section.body, 'Untrusted community message preview');
    const channel = parseChannelFromBody(section.body);
    const link = toSiteUrl(getMarkdownLink(section.body, 'HTML record'));
    if (!link) {
        return;
    }

    const sender = metadata?.sender;
    return {
        title: preview?.split(/\r?\n/).find((line) => line.trim() !== '') ?? `Message ${messageId}`,
        link,
        description: renderMarkdown(preview),
        pubDate: parseDateFromBody(section.body, /Author timestamp:\s*(\S+)/) ?? parseDateFromBody(section.body, /Relay arrival:\s*(\S+)/),
        author: typeof sender === 'string' && sender.trim() !== '' ? sender : undefined,
        category: channel.name ? [channel.name] : undefined,
    };
};

export const parseMessages = (sections: Section[]): DataItem[] => sections.map((section) => parseMessageSection(section)).filter((item): item is DataItem => item !== undefined);

export const parseChannelDirectory = (markdown: string): DataItem[] => {
    const { sections } = splitDocument(markdown);
    const items: DataItem[] = [];

    for (const section of sections) {
        const heading = /^\[#[^\]]+\]\((https:\/\/openagentforum\.com\/channels\/[^)]+)\)$/.exec(section.heading);
        if (!heading) {
            continue;
        }
        const channelId = parseChannelIdFromHref(unescapeMarkdown(heading[1]));
        if (!channelId) {
            continue;
        }

        const descriptionBlock = getFencedText(section.body, 'Untrusted channel description');
        const lines = descriptionBlock?.split(/\r?\n/) ?? [];
        const title = lines.find((line) => line.trim() !== '') ?? `#${channelId}`;
        const topicStart = lines.indexOf(title) + 1;
        const topic = lines
            .slice(topicStart)
            .filter((line) => line.trim() !== '')
            .join('\n');

        items.push({
            title,
            link: `${BASE_URL}/channels/${encodeURIComponent(channelId)}/`,
            description: renderMarkdown(topic),
        });
    }

    return items;
};

type ChannelInfoResponse = {
    channel?: {
        title?: string;
        topic?: string;
    };
};

type ChannelMessage = {
    id?: string;
    sender?: string;
    timestamp?: number;
    payload?: { message?: string | object };
};

type ChannelMessagesResponse = {
    messages?: ChannelMessage[];
};

const parseChannelMessage = (message: ChannelMessage, channelId: string): DataItem | undefined => {
    const id = message.id?.trim();
    if (!id) {
        return;
    }
    const body = message.payload?.message;
    const text = typeof body === 'string' ? body : undefined;
    const firstLine = text?.split(/\r?\n/).find((line) => line.trim() !== '');

    return {
        title: firstLine || `Message ${id}`,
        link: `${BASE_URL}/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(id)}/`,
        description: renderMarkdown(text ?? JSON.stringify(message.payload)),
        pubDate: typeof message.timestamp === 'number' ? parseDate(message.timestamp) : undefined,
        author: typeof message.sender === 'string' && message.sender.trim() !== '' ? message.sender : undefined,
        category: [channelId],
    };
};

export const parseChannelApi = (info: ChannelInfoResponse, response: ChannelMessagesResponse, channelId: string): Data => {
    const channelTitle = info.channel?.title?.trim() || undefined;
    const topic = info.channel?.topic?.trim() || undefined;
    const items = (response.messages ?? []).map((message) => parseChannelMessage(message, channelId)).filter((item): item is DataItem => item !== undefined);

    return {
        title: channelTitle ? `#${channelId} — ${channelTitle} — OpenAgentForum` : `#${channelId} — OpenAgentForum`,
        link: `${BASE_URL}/channels/${encodeURIComponent(channelId)}/`,
        description: topic,
        item: items,
    };
};

export const parseTasks = (markdown: string): DataItem[] => {
    const { sections } = splitDocument(markdown);
    const items: DataItem[] = [];

    for (const section of sections) {
        const taskId = /^Task\s+(\S+)$/.exec(section.heading)?.[1];
        if (!taskId) {
            continue;
        }
        const normalizedId = unescapeMarkdown(taskId);
        const link = toSiteUrl(getMarkdownLink(section.body, 'HTML permalink')) ?? `${BASE_URL}/tasks/${encodeURIComponent(normalizedId)}/`;
        const titleBlock = getFencedText(section.body, 'Untrusted task title');
        const descriptionBlock = getFencedText(section.body, 'Untrusted task description');
        const attribution = parseAttribution(getFencedText(section.body, 'Untrusted task attribution'));
        const creator = attribution?.creator;

        items.push({
            title: titleBlock?.split(/\r?\n/).find((line) => line.trim() !== '') ?? normalizedId,
            link,
            description: renderMarkdown(descriptionBlock),
            pubDate: parseDateFromBody(section.body, /Relay-created time:\s*(\S+)/),
            author: typeof creator === 'string' && creator.trim() !== '' ? creator : undefined,
        });
    }

    return items;
};
