import cache from '@/utils/cache';
import got from '@/utils/got';
import logger from '@/utils/logger';
import { parseDate } from '@/utils/time';

// The moments endpoint omits cards attached to a pin, so only pin feed routes enrich items from the detail endpoint.
const enrichTargetContent = async (target) => {
    if (!target?.id) {
        return target;
    }

    try {
        const content = await cache.tryGet(`zhihu:pin:detail-content:${target.id}`, async () => {
            const { data } = await got(`https://api.zhihu.com/pins/${target.id}`);
            return data?.content;
        });

        return {
            ...target,
            content: Array.isArray(content) && content.length > 0 ? content : target.content,
        };
    } catch (error) {
        logger.debug(`Failed to fetch Zhihu pin detail ${target.id}: ${error instanceof Error ? error.message : String(error)}`);
        return target;
    }
};

const generateDescription = (target, description = '') => {
    for (const item of target.content) {
        switch (item.type) {
            case 'text':
                description += `<div>${item.content}</div>`;
                break;

            case 'image':
                description += `<img src="${item.url}" />`;
                break;

            case 'video':
                try {
                    description += `<video controls preload="metadata" width="${item.playlist.hd.width}" height="${item.playlist.hd.height}" poster="${item.cover_info.thumbnail}" src="${item.playlist.hd.play_url}"></video>`;
                } catch {
                    const video = item.playlist.find((v) => v.quality === 'hd') ?? item.playlist.at(-1);
                    description += `<video controls preload="metadata" width="${video.width}" height="${video.height}" poster="${item.thumbnail}" src="${video.url}"></video>`;
                }
                break;

            case 'link':
                description += `<div><a href="${item.url}">${item.title}</a><br><img src="${item.image_url}" /></div>`;
                break;

            case 'link_card': {
                const label = item.title || item.data_draft_title || (item.data_content_type === 'ANSWER' ? '查看引用回答' : '查看引用内容');
                description += `<div><a href="${item.url}">${label}</a></div>`;
                break;
            }

            default:
                description += '未知类型，请点击<a href="https://github.com/DIYgod/RSSHub/issues">链接</a>提交issue';
        }
    }
    return description;
};

export const generateData = (data) =>
    data.map((item) => {
        const target = item.target ?? item;
        const pubDate = parseDate(target.created, 'X');
        const updated = parseDate(target.updated, 'X');
        const author = target.author.name;
        const title = target.excerpt_title;
        const link = `https://www.zhihu.com/pin/${target.id}`;
        let description = generateDescription(target);
        if (target.origin_pin !== undefined) {
            const t = target.origin_pin;
            const origin_link = `<a href="https://www.zhihu.com/pin/${t.id}">转发原文</a>：`;
            const origin_description = generateDescription(t, `<a href="https://www.zhihu.com${t.author.url}">${t.author.name}</a>：`);
            description += ` ${origin_link} ${origin_description}`;
        }
        return {
            title,
            description,
            author,
            pubDate,
            updated,
            category: target.tags,
            link,
        };
    });

const detailConcurrency = 3;

const mapWithConcurrency = async <T, R>(items: T[], mapper: (item: T) => Promise<R>, concurrency: number): Promise<R[]> => {
    const results = Array.from<R>({ length: items.length });
    let nextIndex = 0;
    const runNext = async (): Promise<void> => {
        const index = nextIndex++;
        if (index >= items.length) {
            return;
        }
        results[index] = await mapper(items[index]);
        await runNext();
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runNext()));
    return results;
};

export const generateDataWithDetails = async <T extends { target?: object }>(data: T[]) => {
    const enrichedData = await mapWithConcurrency(
        data,
        async (item) => {
            const target = item.target ?? item;
            const enrichedTarget = await enrichTargetContent(target);
            return item.target ? { ...item, target: enrichedTarget } : enrichedTarget;
        },
        detailConcurrency
    );

    return generateData(enrichedData);
};
