import type { Context } from 'hono';

import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';

import { resolveTargetUrl } from './utils';

const maxFeedBytes = 8 * 1024 * 1024;

export const route: Route = {
    path: '/:url{.+}',
    name: 'Feed proxy',
    maintainers: ['DZDZzzZ'],
    example: '/proxy/https://www.example.com/feed.xml',
    parameters: {
        url: '源 RSS 完整地址，例如 https://example.com/feed.xml。源地址自带的 ? 查询串可直接写在后面。',
    },
    handler,
    categories: ['other'],
    description: `由 RSSHub 服务器代替客户端向源站取 feed，并把响应**原样返回**：不解析、不重排条目、不套用 RSSHub 的 \`limit\` / \`filter\` 等参数，源 feed 的字段、顺序和编码都保留。

用法：\`/proxy/https://example.com/feed.xml\`。源地址带查询串时直接拼接，例如 \`/proxy/https://example.com/feed?category=tech\`；若源 URL 已整体编码（\`.xml%3Fa%3D1\`）也能识别。

限制：只支持 http/https，拒绝 localhost、内网与保留 IP（防 SSRF），单篇响应上限 8 MB。DNS 重绑定不在拦截范围内；若实例公网可访问，建议另外配置访问控制。`,
};

async function handler(ctx: Context): Promise<Response> {
    const pathUrl = ctx.req.param('url') ?? '';
    const search = new URL(ctx.req.url).search;
    const target = resolveTargetUrl(pathUrl, search);

    const upstream = await ofetch.raw(target.href, {
        responseType: 'text',
        retry: 0,
        ignoreResponseError: true,
        headers: {
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        },
    });

    const body = upstream._data ?? (await upstream.text());
    if (body.length > maxFeedBytes) {
        throw new Error(`proxy: upstream response exceeds ${maxFeedBytes} bytes`);
    }

    const headers = new Headers({
        'Content-Type': upstream.headers.get('content-type') || 'application/rss+xml; charset=utf-8',
        'Cache-Control': upstream.headers.get('cache-control') || 'public, max-age=900',
    });
    const etag = upstream.headers.get('etag');
    if (etag) {
        headers.set('ETag', etag);
    }
    const lastModified = upstream.headers.get('last-modified');
    if (lastModified) {
        headers.set('Last-Modified', lastModified);
    }

    return new Response(body, { status: upstream.status, headers });
}
