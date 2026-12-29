import JSONbig from 'json-bigint';

import got from '@/utils/got';
import logger from '@/utils/logger';

import type { Item2, Modules } from './api-interface';
import { assertAnswered, RefusedError, retryRefusals } from './refusal';

// The feed of the desktop client has the same posts as that of the web page, but describes them by a list of modules
interface DesktopModules {
    module_author?: Modules['module_author'] & { is_top?: boolean; user: { face: string; mid: number; name: string } };
    module_desc?: { text: string; rich_text_nodes: any[] };
    module_dynamic?: {
        type: string;
        dyn_draw?: { items: Array<{ height: number; src: string; width: number }> };
        dyn_forward?: { item: DesktopPost };
        [key: `dyn_${string}`]: any;
    };
    /** Stands for the original post of a repost once it is gone */
    module_item_null?: { text: string };
    module_stat?: Modules['module_stat'];
    module_topic?: NonNullable<Modules['module_dynamic']>['topic'];
}

interface DesktopPost extends Omit<Item2, 'modules' | 'orig'> {
    modules: Array<DesktopModules & { module_type: string }>;
}

interface OpusItem {
    /** The title, or the text of a post without one */
    content: string;
    cover?: { height: number; url: string; width: number };
    jump_url: string;
    opus_id: string;
}

type OpusItems = Map<string, OpusItem>;

const typePrefix = 'MDL_DYN_TYPE_';
const opusTypes = new Set(['DYNAMIC_TYPE_DRAW', 'DYNAMIC_TYPE_WORD']);

// The content of a post without a title is its text, but without the accounts it mentions and with other words for its links.
// So it is a title unless it has the longest piece of plain text in it.
const getOpusTitle = (item?: OpusItem, desc?: DesktopModules['module_desc']) => {
    if (!item) {
        return '';
    }
    const [longest] = (desc?.rich_text_nodes ?? [])
        .filter((node) => node.type === 'RICH_TEXT_NODE_TYPE_TEXT')
        .map((node) => node.text.trim())
        .toSorted((a, b) => b.length - a.length);
    const sample = (longest || desc?.text || '').slice(0, 20);
    return sample && item.content.includes(sample) ? '' : item.content;
};

const toMajor = (post: DesktopPost, { module_desc: desc, module_dynamic: dynamic }: DesktopModules, opusItems: OpusItems) => {
    if (opusTypes.has(post.type)) {
        return {
            type: 'MAJOR_TYPE_OPUS',
            opus: {
                jump_url: `//www.bilibili.com/opus/${post.id_str}`,
                pics: dynamic?.dyn_draw?.items.map(({ height, src, width }) => ({ height, url: src, width })) ?? [],
                summary: desc,
                title: getOpusTitle(opusItems.get(post.id_str), desc),
            },
        };
    }
    if (!dynamic || dynamic.dyn_forward) {
        return;
    }
    const type = dynamic.type.replace(typePrefix, '');
    const key = type.toLowerCase();
    return { type: `MAJOR_TYPE_${type}`, [key]: dynamic[`dyn_${key}`] };
};

const toOrigin = ({ module_dynamic: dynamic, module_item_null: gone }: DesktopModules, opusItems: OpusItems) => {
    if (gone) {
        return { modules: { module_dynamic: { major: { type: 'MAJOR_TYPE_NONE', none: { tips: gone.text } } } } };
    }
    return dynamic?.dyn_forward && toWebPost(dynamic.dyn_forward.item, opusItems);
};

/** Turns a post of the desktop feed into one of the web feed, with what the routes read of it */
const toWebPost = (post: DesktopPost, opusItems: OpusItems): Item2 => {
    const modules: DesktopModules = Object.assign({}, ...post.modules);
    const { module_author: author, module_desc: desc, module_stat: stat, module_topic: topic } = modules;
    const major = toMajor(post, modules, opusItems);
    return {
        ...post,
        modules: {
            module_author: author && { ...author, face: author.user.face, mid: author.user.mid, name: author.user.name },
            // The web feed has the text of a post with pictures in its opus only
            module_dynamic: { desc: major?.type === 'MAJOR_TYPE_OPUS' ? undefined : desc, major, topic },
            module_stat: stat,
            module_tag: author?.is_top ? { text: '置顶' } : undefined,
        },
        orig: toOrigin(modules, opusItems),
    } as Item2;
};

// An id holds the second in which its post was published
const getPublishedAt = (id: string) => Number(BigInt(id) >> 32n) + 1_498_838_400;

// The desktop feed leaves out articles, and the titles of posts with pictures. The list of a user's articles and pictures has both.
const getOpusItems = async (uid: string): Promise<OpusItems> => {
    try {
        const response = await got(`https://api.bilibili.com/x/polymer/web-dynamic/v1/opus/feed/space?host_mid=${uid}`, {
            headers: {
                Referer: `https://space.bilibili.com/${uid}/article`,
            },
        });
        const { data } = JSONbig.parse(response.body);
        return new Map((data?.items ?? []).map((item: OpusItem) => [item.opus_id, item]));
    } catch (error) {
        logger.warn(`[bilibili/dynamic] articles and titles are missing from the desktop feed of ${uid}: ${error}`);
        return new Map();
    }
};

const toArticle = (item: OpusItem, author: Modules['module_author']) =>
    ({
        id_str: item.opus_id,
        modules: {
            module_author: { ...author, pub_ts: getPublishedAt(item.opus_id) },
            module_dynamic: {
                major: { type: 'MAJOR_TYPE_OPUS', opus: { jump_url: item.jump_url, pics: item.cover ? [item.cover] : [], title: item.content } },
            },
        },
        type: 'DYNAMIC_TYPE_ARTICLE',
        visible: true,
    }) as unknown as Item2;

const fetchDesktopPosts = (uid: string, offset: string): Promise<DesktopPost[]> =>
    retryRefusals(async () => {
        const response = await got(`https://api.bilibili.com/x/polymer/web-dynamic/desktop/v1/feed/space?host_mid=${uid}&page=1&offset=${offset}&platform=desktop&features=itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote`, {
            headers: {
                Referer: `https://space.bilibili.com/${uid}/`,
            },
        });
        const { data, ...answer } = JSONbig.parse(response.body);
        assertAnswered(answer, 'fetching the desktop feed');
        // A refusal looks like a user without posts
        if (!data?.items?.length) {
            throw new RefusedError('The desktop feed has no posts, which is also how Bilibili refuses a request');
        }
        return data.items;
    });

/**
 * The newest posts of a user as the desktop client gets them, in the format of the web feed. It needs no cookie, and it answers
 * servers in data centers whose requests for the web feed are always refused.
 */
export const getDesktopFeed = async (uid: string, offset = ''): Promise<Item2[]> => {
    const desktopPosts = await fetchDesktopPosts(uid, offset);
    // The list starts with the newest one, so it does not fit to a later page
    const opusItems: OpusItems = offset ? new Map() : await getOpusItems(uid);
    const posts = desktopPosts.map((post) => toWebPost(post, opusItems));

    const ids = new Set(posts.map((post) => post.id_str));
    const oldest = Math.min(...posts.filter((post) => !post.modules.module_tag).map((post) => getPublishedAt(post.id_str)));
    const articles = opusItems
        .values()
        .filter((item) => !ids.has(item.opus_id) && getPublishedAt(item.opus_id) > oldest)
        .toArray();
    return [...posts, ...articles.map((item) => toArticle(item, posts[0].modules.module_author))];
};
