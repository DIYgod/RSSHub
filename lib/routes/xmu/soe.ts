import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import pMap from 'p-map';

import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Data, DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

const origin = 'https://soe.xmu.edu.cn';
const sections = {
    'djsz/gzdt': '党建思政工作动态',
    'djsz/llxx': '理论学习',
    'djsz/szg': '思政工作',
    'djsz/zbfc': '支部风采',
    'jwjl1/jhx': '交换项目',
    'jwjl1/jldt': '交流动态',
    'kxyj/gzlw': '工作论文',
    'kxyj/kydt': '科研动态',
    'kxyj/lwfb': '论文发表',
    'kxyj/xshy/xshy': '学术会议',
    'kxyj/xsjz/xsjz': '学术讲座',
    'kxyj/xsrl': '学术日历',
    'kxyj/xzzq': '科研下载专区',
    'rcpy/bk1/jwxx': '本科教务信息',
    'rcpy/bk1/xsfc': '本科学生风采',
    'rcpy/xshbs1/cgzs': '学术硕博成果展示',
    'rcpy/xshbs1/jpkc': '精品课程',
    'rcpy/xshbs1/jwhz': '学术硕博境外合作',
    'rcpy/xshbs1/jwxx': '学术硕博教务信息',
    'rcpy/xshbs1/zsxx': '学术硕博招生信息',
    'rcpy/zs2/jwxx': '专业硕士教务信息',
    'rcpy/zs2/zsxx1/fqrz': '非全日制专业硕士招生信息',
    'rcpy/zs2/zsxx1/qrz': '全日制专业硕士招生信息',
    'rcpy/zxxsdxly': '中小学生冬夏令营',
    'rwgs/ls': '人物故事 · 老师',
    'rwgs/xs': '人物故事 · 学生',
    'shfw1/rcpx': '人才培训',
    'shfw1/shdy': '社会调研',
    'shfw1/zkcg': '智库成果',
    'szdw1/jszp': '教师招聘',
    'xsgz/jcsj': '精彩瞬间',
    'xsgz/kcxs': '科创学术',
    'xsgz/pjpy': '评奖评优',
    'xsgz/shsj': '社会实践',
    'xsgz/tzgg': '学生工作通知公告',
    'xsgz/xsdt': '学生动态',
    'xwzx/mtjy': '媒体经院',
    'xwzx/tzgg': '学院通知公告',
    'xwzx/xyxw': '学院新闻',
    'yyzj/hkmy': '回馈母院',
    'yyzj/yygs': '院友故事',
    'yyzj/yyhd': '院友活动',
};

function isSection(path: string): path is keyof typeof sections {
    return Object.hasOwn(sections, path);
}

function sectionUrl(path: string) {
    switch (path) {
        case 'rcpy/xshbs1/jpkc':
            return 'https://netcourse.xmu.edu.cn/';
        case 'szdw1/jszp':
            return `${origin}/szdw1_jszp.jsp?urltype=tree.TreeTempUrl&wbtreeid=6591`;
        default:
            return `${origin}/${path}.htm`;
    }
}

export const route: Route = {
    path: '/soe/:path{.+}',
    categories: ['university'],
    example: '/xmu/soe/rcpy/xshbs1/cgzs',
    name: '经济学院',
    maintainers: ['linsenwang'],
    parameters: { path: '栏目路径，保留官网目录层级并去掉 .htm 后缀，具体见下表' },
    radar: Object.entries(sections).map(([path, name]) => {
        const { host, pathname } = new URL(sectionUrl(path));
        return {
            title: `经济学院 · ${name}`,
            source: [host + pathname],
            target: `/soe/${path}`,
        };
    }),
    description: `学术日历汇总学术讲座和学术会议，按通知发布时间排序。境外合作为单篇项目介绍，交流通知可订阅交换项目和交流动态。微信等站外文章保留原文链接。

| 栏目 | 订阅路径 |
| --- | --- |
${Object.entries(sections)
    .map(([path, name]) => `| [${name}](${sectionUrl(path)}) | /xmu/soe/${path} |`)
    .join('\n')}`,
    handler: (ctx) => getFeed(ctx.req.param().path),
};

async function fetchArticle(link: string) {
    const response = await ofetch(link);
    const $ = load(response);
    const body = $('.ar_article');
    // Inline PDF viewers would disappear when RSSHub strips scripts.
    body.find('script').each((_, script) => {
        const pdf = $(script)
            .text()
            .match(/showVsbpdfIframe\(["'](\/virtual_attach_file\.vsb\?[^"']+)["']/)?.[1];
        if (pdf) {
            $(script).replaceWith($('<a>').attr('href', pdf).text('查看 PDF'));
        }
    });
    body.find('style, script').remove();
    const author = body.find('th:contains("作者")').next().text() || $('.ar_tit span:contains("作者")').text().replace('作者：', '').trim();
    body.find('th:contains("作者")').parent().remove();
    const date = $('.ar_tit span:contains("时间：")').first().text().split('：', 2)[1];

    // The CMS places downloadable attachments outside the article body.
    $('form li a[href*="/system/_content/download.jsp"]')
        .not('.ar_article a')
        .each((_, a) => {
            body.append($('<p>').append(a));
        });
    const photos = $('[id^="pagepicimgs"] > span');
    const captions = $('[id^="pagepiccontents"] > textarea');
    const gallery = $('<div>');
    photos.each((index, photo) => {
        gallery.append($('<img>').attr('src', $(photo).text()), captions.eq(index).text());
    });

    return {
        description: body.html() || gallery.html(),
        author: author || undefined,
        pubDate: parseDate(date, ['YYYY年MM月DD日 HH:mm', 'YYYY-MM-DD', 'YYYYMMDD'], 8),
    };
}

async function getArticles(link: string) {
    const response = await ofetch(link);
    const $ = load(response);
    const list = new Map<string, DataItem & { link: string }>();
    // The admissions page has a separate portal shortcut without a date badge.
    $('.list8s1 > li > a:has(.time), .list22 > li > a, .list40 > li > a, .list21 > li > a').each((_, element) => {
        const a = $(element);
        const href = a.attr('href');
        if (!href || !URL.canParse(href, link)) {
            return;
        }
        const url = new URL(href, link);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return;
        }
        const date =
            a.children('span').first().text() ||
            a.find('h6').text() ||
            a
                .find('p')
                .first()
                .text()
                .match(/\d{4}-\d{2}-\d{2}\s*$/)?.[0] ||
            '';
        list.set(url.href, {
            title: a.find('h4').text(),
            link: url.href,
            pubDate: parseDate(date, ['YYYY-MM-DD', 'YYYY.MM.DD'], 8),
            description: a.find('p').toString() || undefined,
        });
    });
    return list.values().toArray();
}

function getCourses($: CheerioAPI, link: string) {
    return $('.js-course-name[href]')
        .toArray()
        .map((element) => {
            const a = $(element);
            return {
                title: a.find('br').length ? a.contents().last().text() : a.text(),
                link: new URL(a.attr('href')!, link).href,
                author: a.closest('li').find('.item-task').first().text(),
            };
        });
}

async function addArticleDetails(entry: DataItem & { link: string }) {
    const { link } = entry;
    if (!link.startsWith(`${origin}/info/`)) {
        return entry;
    }
    try {
        const detail = await cache.tryGet(link, () => fetchArticle(link));
        return {
            ...entry,
            author: detail.author,
            description: detail.description || entry.description,
            pubDate: entry.pubDate ?? detail.pubDate,
        };
    } catch (error) {
        logger.warn(`Failed to load XMU article ${link}: ${error}`);
        return entry;
    }
}

async function getFeed(path: string): Promise<Data> {
    if (!isSection(path)) {
        throw new InvalidParameterError(`Unknown section. Supported values: ${Object.keys(sections).join(', ')}`);
    }
    const name = sections[path];
    const link = sectionUrl(path);
    const title = `厦门大学经济学院 - ${name}`;
    const feed = { title, link, language: 'zh-CN' as const };
    if (path === 'rcpy/xshbs1/jpkc' || path === 'rcpy/xshbs1/jwhz') {
        const response = await ofetch(link);
        const $ = load(response);
        const item =
            path === 'rcpy/xshbs1/jpkc'
                ? getCourses($, link)
                : $('#vsb_content')
                      .toArray()
                      .map((element) => ({ title, link, description: $(element).html() }));
        return { ...feed, item };
    }

    // Combine the two current lists instead of downloading the entire calendar archive.
    const list = path === 'kxyj/xsrl' ? (await Promise.all([getArticles(sectionUrl('kxyj/xsjz/xsjz')), getArticles(sectionUrl('kxyj/xshy/xshy'))])).flat() : await getArticles(link);
    const item = await pMap(list, addArticleDetails, { concurrency: 3 });
    return { ...feed, item };
}
