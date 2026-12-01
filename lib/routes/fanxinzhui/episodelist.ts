import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';

import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';

/**
 * 链接协议与展示类型解析结果实体
 */
interface ResolvedLinkType {
    /** 展示用的资源类型名称（磁力、ed2k、具体网盘名或兜底名称“网盘”） */
    label: string;
    /** 链接协议分类 */
    type: 'magnet' | 'ed2k' | 'pan';
}

/**
 * 解析后的单条下载资源实体
 */
interface DownloadLinkEntity {
    /** 展示用的资源类型名称 */
    label: string;
    /** 真实下载链接地址 */
    href: string;
    /** 提取密码（无密码时为空字符串） */
    password: string;
    /** 链接协议分类 */
    type: 'magnet' | 'ed2k' | 'pan';
}

/**
 * 剧集公共元数据实体
 */
interface DramaMetadataEntity {
    /** 剧集主标题 */
    title: string;
    /** 剧集封面图地址 */
    image?: string;
    /** 汇总后的频道级纯文本描述信息 */
    description: string;
}

/**
 * 根据真实链接协议与域名识别资源类型及网盘名称
 * @param href 原始下载链接地址
 * @returns 解析后的类型名称与协议分类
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
        // 非标准 HTTP(S) 链接回退至兜底网盘类型
    }

    return { label: '网盘', type: 'pan' };
}

/**
 * 将 HTML 片段中的 <br> 标签还原为换行、移除指定子节点并清洗为规范纯文本
 * @param html 原始 HTML 片段
 * @param removeSelector 需要剔除的子节点选择器（可选）
 * @returns 清洗后的纯文本内容
 */
function extractCleanText(html: string | null, removeSelector?: string): string {
    if (!html) {
        return '';
    }
    const $fragment = load(html);
    if (removeSelector) {
        $fragment(removeSelector).remove();
    }
    $fragment('br').replaceWith('\n');
    return $fragment
        .text()
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
}

/**
 * 解析剧集主标题、封面图及带多级兜底的公共简介信息
 * @param $ Cheerio 页面实例
 * @param id 剧集 ID
 * @returns 剧集公共元数据实体
 */
function extractDramaMetadata($: CheerioAPI, id: string): DramaMetadataEntity {
    // 1. 解析剧集主标题
    const title =
        $('.resource_title h2').first().text().trim() ||
        $('title')
            .text()
            .replace(/[_-]\s*追新番.*$/, '')
            .trim() ||
        `追新番 ${id}`;

    // 2. 解析剧集封面图
    const image = $('.resource_content .image img').first().attr('src')?.trim();

    // 3. 提取更新状态备注
    const remark = $('.resource_title .remark').first().text().trim();

    // 4. 提取剧集基础信息（优先 li 列表，缺失时回退至 p 段落）
    const $infoNodes = $('.resource_content .info li').length ? $('.resource_content .info li') : $('.resource_content .info p');
    const infoLines = $infoNodes
        .toArray()
        .map((node) => $(node).text().replaceAll(/\s+/g, ' ').trim())
        .filter(Boolean);

    // 5. 提取剧情简介（三级兜底：.intro_text -> .resource_intro -> meta description）
    let intro = extractCleanText($('.resource_intro .intro_text').first().html());

    if (!intro && $('.resource_intro').length) {
        intro = extractCleanText($('.resource_intro').first().html(), '.intro_title');
    }

    if (!intro) {
        intro = $('meta[name="description"]').attr('content')?.trim() || $('meta[property="og:description"]').attr('content')?.trim() || '';
    }

    // 6. 汇总频道级纯文本描述，全部缺失时启用最终兜底文案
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
    // 路由路径，最终访问地址为 /fanxinzhui/episodelist/:id
    path: '/episodelist/:id',
    // 所属分类，与追新番命名空间保持一致
    categories: ['multimedia'],
    // 文档与测试用的有效示例路径
    example: '/fanxinzhui/episodelist/2698',
    // 路由参数说明
    parameters: {
        id: '剧集 ID，可在剧集详情页 URL 中获取（例如 https://www.fanxinzhui.com/rr/2698 中的 2698）',
    },
    // 功能特性声明（存在真实磁力链接时输出 BT 附件）
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: true,
        supportPodcast: false,
        supportScihub: false,
    },
    // RSSHub Radar 自动识别规则（保留原站 /rr/:id 匹配规则）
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
 * 路由主处理函数：抓取指定追新番剧集详情页，按真实链接协议与域名解析各单集资源列表
 */
async function handler(ctx) {
    const id = ctx.req.param('id');
    const baseUrl = 'https://www.fanxinzhui.com';
    const currentUrl = `${baseUrl}/rr/${id}`;

    // 发起 HTTP 请求获取剧集详情页 HTML 文本
    const response = await ofetch(currentUrl);
    const $ = load(response);

    // 解析剧集标题、封面图及带多级兜底的公共简介信息
    const metadata = extractDramaMetadata($, id);

    // 遍历资源列表中的每个单集条目
    const items: DataItem[] = $('ul.item_list > li')
        .toArray()
        .map((elem) => {
            const $item = $(elem);

            // 提取季集编号（如 S25E06）与完整单集文件名
            const season = $item.find('span.season').first().text().trim();
            const episodeName = $item.find('span.item').first().text().trim();
            const episodeTitle = episodeName || season;

            if (!episodeTitle) {
                return null;
            }

            // 按真实链接协议与域名分类解析当前单集的全部下载方式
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

            // 按“类型：地址”格式拼装单集正文 HTML，密码非空时追加“密码：xxx”
            const downloadLines = downloadEntities.map((entity) => {
                const linkPart = `${entity.label}：<a href="${entity.href}">${entity.href}</a>`;
                const pwdPart = entity.password ? ` 密码：<code>${entity.password}</code>` : '';
                return `<li>${linkPart}${pwdPart}</li>`;
            });

            const descriptionHtml = downloadLines.length > 0 ? `<p><strong>${episodeTitle}</strong></p><ul>${downloadLines.join('')}</ul>` : `<p>${episodeTitle}</p>`;

            // 使用「页面地址 + 季集编号 + 文件名」生成稳定且唯一的 GUID，兼容同集多清晰度场景
            const guidSuffix = season ? `${season}-${episodeTitle}` : episodeTitle;

            const itemData: DataItem = {
                title: episodeTitle,
                link: currentUrl,
                guid: `${currentUrl}#${guidSuffix}`,
                description: descriptionHtml,
            };

            // 仅当存在真实 magnet:? 协议链接时才写入标准 BT enclosure 字段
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
