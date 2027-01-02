import { load } from 'cheerio';
import { decodeHTML } from 'entities';
import type { Context } from 'hono';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data } from '@/types';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

interface WpPost {
    date_gmt: string;
    modified_gmt: string;
    link: string;
    title: { rendered: string };
    content?: { rendered?: string };
    _embedded?: {
        author?: Array<{ name: string }>;
        'wp:featuredmedia'?: Array<{ source_url?: string; alt_text?: string; caption?: { rendered?: string } }>;
        'wp:term'?: Array<Array<{ name: string }>>;
    };
}

export const TOPIC_TABLE_EN = `| Topic | Slug |
| --- | --- |
| Artificial Intelligence (AI) | \`artificial-intelligence\` |
| Automotive and autonomous machines | \`automotive-autonomous-machines\` |
| Cloud computing | \`cloud-computing\` |
| Company news | \`company\` |
| Gaming | \`gaming\` |
| High-performance computing | \`hpc\` |
| Internet of Things (IoT) | \`internet-of-things\` |
| Investor news | \`investor\` |
| Network infrastructure | \`network-infrastructure\` |
| PCs and laptops | \`pc-laptops\` |
| Reports | \`reports\` |
| Robotics | \`robotics\` |
| Security | \`security\` |
| Silicon | \`silicon\` |
| Smartphones | \`smartphones\` |
| Software | \`software\` |
| Sustainability and social impact | \`sustainability-and-social-impact\` |
| Wearables | \`wearables\` |`;

export const TOPIC_TABLE_ZH = `| 专题 | Slug |
| --- | --- |
| 人工智能（AI） | \`artificial-intelligence\` |
| 汽车与自动驾驶 | \`automotive-autonomous-machines\` |
| 云计算 | \`cloud-computing\` |
| 公司新闻 | \`company\` |
| 游戏 | \`gaming\` |
| 高性能计算（HPC） | \`hpc\` |
| 物联网（IoT） | \`internet-of-things\` |
| 投资者新闻 | \`investor\` |
| 网络基础设施 | \`network-infrastructure\` |
| PC 与笔记本 | \`pc-laptops\` |
| 报告 | \`reports\` |
| 机器人 | \`robotics\` |
| 安全 | \`security\` |
| 芯片与硅技术 | \`silicon\` |
| 智能手机 | \`smartphones\` |
| 软件 | \`software\` |
| 可持续发展与社会影响 | \`sustainability-and-social-impact\` |
| 可穿戴设备 | \`wearables\` |`;

export const fetchNewsroomData = async (
    ctx: Context,
    options: {
        endpoint: 'news' | 'posts';
        titlePrefix: string;
        baseLink: string;
    }
): Promise<Data> => {
    const topicSlug = ctx.req.param('topic');
    const topic =
        topicSlug && topicSlug !== 'all'
            ? await cache.tryGet(`arm:newsroom:topic:${topicSlug}`, async () => {
                  const topics = await ofetch<Array<{ id: number; name: string; link: string }>>('https://newsroom.arm.com/wp-json/wp/v2/topics', {
                      query: { slug: topicSlug, _fields: 'id,name,link' },
                  });
                  if (topics.length === 0) {
                      throw new InvalidParameterError(`Topic "${topicSlug}" not found.`);
                  }
                  return topics[0];
              })
            : undefined;

    const posts = await ofetch<WpPost[]>(`https://newsroom.arm.com/wp-json/wp/v2/${options.endpoint}`, {
        query: {
            per_page: Math.min(getRouteLimit(ctx, 20), 100),
            _embed: 'wp:featuredmedia,wp:term,author',
            _fields: 'date_gmt,modified_gmt,link,title,content,_links,_embedded',
            topics: topic?.id,
        },
    });

    return {
        title: topic ? `${options.titlePrefix} - ${topic.name}` : options.titlePrefix,
        link: topic?.link ?? options.baseLink,
        description: "Stay informed with Arm's top stories, insights, and conversations.",
        language: 'en',
        item: posts.map((post) => {
            const $ = load(post.content?.rendered ?? '', null, false);
            $('style').remove();

            const featured = post._embedded?.['wp:featuredmedia']?.[0];
            const featuredUrl = featured?.source_url ?? '';
            const stem = featuredUrl
                .slice(featuredUrl.lastIndexOf('/') + 1)
                .replace(/-(?:scaled|\d+x\d+)(?=\.[^.]+$)/, '')
                .replace(/\.[^.]+$/, '');
            const inBody = $('img').is((_, img) => ($(img).attr('src') ?? '').includes(stem) || ($(img).attr('srcset') ?? '').includes(stem));
            if (!inBody) {
                const figure = $('<figure>').append($('<img>').attr('src', featuredUrl));
                if (featured?.alt_text) {
                    figure.children('img').attr('alt', featured.alt_text);
                }
                const caption = featured?.caption?.rendered?.trim();
                if (caption) {
                    figure.append($('<figcaption>').html(caption));
                }
                $.root().prepend(figure);
            }

            const [{ name }] = post._embedded?.author ?? [];
            return {
                title: decodeHTML(post.title.rendered)
                    .replaceAll(/[\u{200B}-\u{200D}\u{FEFF}]/gu, '')
                    .replaceAll('\u{00A0}', ' '),
                link: post.link,
                description: $.html(),
                pubDate: parseDate(`${post.date_gmt}Z`),
                updated: parseDate(`${post.modified_gmt}Z`),
                author: name === 'anonymous' ? undefined : [{ name }],
                category: (post._embedded?.['wp:term'] ?? []).flat().map((term) => term.name),
                image: featured?.source_url,
            };
        }),
    };
};
