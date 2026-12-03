import type { Context } from 'hono';
import Parser from 'rss-parser';

import { config } from '@/config';
import type { Data, DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { extractFullContent, extractImageUrl, resolveTargetUrl } from './utils';

const maxFeedBytes = 8 * 1024 * 1024;

interface ProxyFeedMeta {
    'itunes:author'?: string;
    'itunes:summary'?: string;
    'itunes:explicit'?: string;
    'itunes:image'?: unknown;
    'itunes:category'?: unknown;
    language?: string;
}

interface ProxyFeedItem {
    id?: string;
    'content:encoded'?: string;
    'dc:creator'?: string;
    'itunes:duration'?: string;
    'itunes:image'?: unknown;
    'itunes:author'?: string;
    image?: unknown;
    'media:content'?: unknown;
    'media:thumbnail'?: unknown;
    magnet?: string;
}

const parser = new Parser<ProxyFeedMeta, ProxyFeedItem>({
    customFields: {
        feed: ['itunes:author', 'itunes:summary', 'itunes:explicit', 'itunes:image', 'itunes:category', 'language'],
        item: [
            'id',
            'content:encoded',
            'dc:creator',
            'itunes:duration',
            'itunes:image',
            'itunes:author',
            'image',
            'media:content',
            'media:thumbnail',
            'magnet',
        ],
    },
    headers: {
        'User-Agent': config.ua,
    },
});

export const route: Route = {
    path: '/',
    name: 'Feed proxy',
    maintainers: ['DZDZzzZ'],
    example: '/proxy?url=https%3A%2F%2Fwww.example.com%2Ffeed.xml',
    parameters: {
        url: '源 RSS 完整地址（需 URL 编码），例如 https://example.com/feed.xml。源地址自带的 ? 查询串编码后包含在 url 里，不会与 RSSHub 参数混淆。',
    },
    handler,
    categories: ['other'],
    description: `由 RSSHub 服务器代替客户端向源站取 feed，再把条目交给 RSSHub 标准管线处理。这样 \`?image_hotlink_template=\`、\`?multimedia_hotlink_template=\` 以及 \`limit\` / \`filter\` 等所有 RSSHub 参数都能正常使用。

**订阅链接格式**：\`/proxy?url=<源地址的 URL 编码>\`。源地址必须整体 URL 编码，例如：

\`\`\`
/proxy?url=https%3A%2F%2Fexample.com%2Ffeed%3Fcategory%3Dtech&image_hotlink_template=https%3A%2F%2Fi3.wp.com%2F%24%7Bhost%7D%24%7Bpathname%7D
\`\`\`

**开启图片代理**：\`image_hotlink_template\` 默认关闭。实例需设置环境变量 \`ALLOW_USER_HOTLINK_TEMPLATE=true\`（或配置全局 \`HOTLINK_TEMPLATE\`），否则该参数会被忽略——这是 RSSHub 自身的安全开关，与本路由无关。模板支持 \`\${host}\` \`\${pathname}\` \`\${href}\` 等 URL 属性，加 \`_ue\` 后缀（如 \`\${pathname_ue}\`）可再做一次 URL 编码。

**已知取舍**：条目经 RSSHub 重新序列化，源 feed 的字段顺序、原始 XML 声明与非标准扩展字段不会原样保留；标准字段（标题/链接/日期/作者/分类/正文/enclosure/封面）都做了映射。源站返回的 Content-Type、ETag 也由 RSSHub 统一生成，不再透传。

**限制**：只支持 http/https，拒绝 localhost、内网与保留 IP（防 SSRF），单篇响应上限 8 MB。DNS 重绑定不在拦截范围内；若实例公网可访问，建议另外配置访问控制。`,
};

async function handler(ctx: Context): Promise<Data> {
    const rawUrl = ctx.req.query('url');
    if (!rawUrl) {
        throw new Error('proxy: missing required query parameter `url`');
    }
    const target = resolveTargetUrl(rawUrl);

    const upstream = await ofetch.raw(target.href, {
        responseType: 'text',
        retry: 0,
        ignoreResponseError: true,
        headers: {
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        },
    });

    const body = upstream._data ?? (await upstream.text());
    if (typeof body !== 'string' || body.length > maxFeedBytes) {
        throw new Error(`proxy: upstream response is empty or exceeds ${maxFeedBytes} bytes`);
    }

    const feed = await parser.parseString(body);

    const items: DataItem[] = feed.items.map((item) => {
        const itunesImage = extractImageUrl(item.itunes?.image ?? item['itunes:image']);
        const image = extractImageUrl(item.image ?? item['media:thumbnail'] ?? item['media:content']) ?? itunesImage;
        const enclosure = item.enclosure;

        return {
            title: item.title ?? item.link ?? 'Untitled',
            link: item.link,
            description: extractFullContent(item),
            pubDate: item.isoDate ?? item.pubDate,
            author: item.creator ?? item['dc:creator'] ?? item.itunes?.author ?? item['itunes:author'],
            category: item.categories,
            guid: item.guid,
            id: item.id,
            image,
            itunes_item_image: itunesImage,
            itunes_duration: item['itunes:duration'],
            enclosure_url: enclosure?.url,
            enclosure_type: enclosure?.type,
            enclosure_length: enclosure?.length ? Number(enclosure.length) : undefined,
        };
    });

    return {
        title: feed.title ?? target.hostname,
        link: feed.link ?? target.href,
        description: feed.description,
        image: extractImageUrl(feed.image?.url ?? feed.itunes?.image ?? feed['itunes:image']),
        language: (feed.language ?? feed['language']) as Data['language'],
        itunes_author: feed.itunes?.author ?? feed['itunes:author'],
        itunes_explicit: feed.itunes?.explicit ?? feed['itunes:explicit'],
        item: items,
    };
}
