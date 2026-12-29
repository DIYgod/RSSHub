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
const sections: Record<string, [name: string, path: string]> = {
    xyxw: ['学院新闻', '/xwzx/xyxw.htm'],
    mtjy: ['媒体经院', '/xwzx/mtjy.htm'],
    tzgg: ['学院通知公告', '/xwzx/tzgg.htm'],
    gzdt: ['党建思政工作动态', '/djsz/gzdt.htm'],
    llxx: ['理论学习', '/djsz/llxx.htm'],
    zbfc: ['支部风采', '/djsz/zbfc.htm'],
    szg: ['思政工作', '/djsz/szg.htm'],
    bkjwxx: ['本科教务信息', '/rcpy/bk1/jwxx.htm'],
    xsfc: ['本科学生风采', '/rcpy/bk1/xsfc.htm'],
    zsxx: ['学术硕博招生信息', '/rcpy/xshbs1/zsxx.htm'],
    jwxx: ['学术硕博教务信息', '/rcpy/xshbs1/jwxx.htm'],
    cgzs: ['学术硕博成果展示', '/rcpy/xshbs1/cgzs.htm'],
    jwhz: ['学术硕博境外合作', '/rcpy/xshbs1/jwhz.htm'],
    jpkc: ['精品课程', 'https://netcourse.xmu.edu.cn/'],
    qrz: ['全日制专业硕士招生信息', '/rcpy/zs2/zsxx1/qrz.htm'],
    fqrz: ['非全日制专业硕士招生信息', '/rcpy/zs2/zsxx1/fqrz.htm'],
    zsjwxx: ['专业硕士教务信息', '/rcpy/zs2/jwxx.htm'],
    zxxsdxly: ['中小学生冬夏令营', '/rcpy/zxxsdxly.htm'],
    kydt: ['科研动态', '/kxyj/kydt.htm'],
    xsrl: ['学术日历', '/kxyj/xsrl.htm'],
    xsjz: ['学术讲座', '/kxyj/xsjz/xsjz.htm'],
    xshy: ['学术会议', '/kxyj/xshy/xshy.htm'],
    lwfb: ['论文发表', '/kxyj/lwfb.htm'],
    gzlw: ['工作论文', '/kxyj/gzlw.htm'],
    xzzq: ['科研下载专区', '/kxyj/xzzq.htm'],
    jszp: ['教师招聘', '/szdw1_jszp.jsp?urltype=tree.TreeTempUrl&wbtreeid=6591'],
    jhx: ['交换项目', '/jwjl1/jhx.htm'],
    jldt: ['交流动态', '/jwjl1/jldt.htm'],
    xsdt: ['学生动态', '/xsgz/xsdt.htm'],
    xstzgg: ['学生工作通知公告', '/xsgz/tzgg.htm'],
    pjpy: ['评奖评优', '/xsgz/pjpy.htm'],
    kcxs: ['科创学术', '/xsgz/kcxs.htm'],
    shsj: ['社会实践', '/xsgz/shsj.htm'],
    jcsj: ['精彩瞬间', '/xsgz/jcsj.htm'],
    yyhd: ['院友活动', '/yyzj/yyhd.htm'],
    yygs: ['院友故事', '/yyzj/yygs.htm'],
    hkmy: ['回馈母院', '/yyzj/hkmy.htm'],
    zkcg: ['智库成果', '/shfw1/zkcg.htm'],
    rcpx: ['人才培训', '/shfw1/rcpx.htm'],
    shdy: ['社会调研', '/shfw1/shdy.htm'],
    ls: ['人物故事 · 老师', '/rwgs/ls.htm'],
    xs: ['人物故事 · 学生', '/rwgs/xs.htm'],
};

export const route: Route = {
    path: '/soe/:type',
    categories: ['university'],
    example: '/xmu/soe/cgzs',
    name: '经济学院',
    maintainers: ['linsenwang'],
    parameters: { type: '栏目代码，见下表' },
    radar: Object.entries(sections).map(([type, [name, path]]) => ({
        title: `经济学院 · ${name}`,
        source: [new URL(path, origin).href.replace('https://', '')],
        target: `/soe/${type}`,
    })),
    description: `学术日历汇总学术讲座和学术会议，按通知发布时间排序。境外合作为单篇项目介绍，交流通知可订阅交换项目和交流动态。微信等站外文章保留原文链接。

| 栏目 | 代码 |
| --- | --- |
${Object.entries(sections)
    .map(([type, [name, path]]) => `| [${name}](${new URL(path, origin).href}) | ${type} |`)
    .join('\n')}`,
    handler: (ctx) => getFeed(ctx.req.param().type),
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

export async function getFeed(type: string): Promise<Data> {
    if (!Object.hasOwn(sections, type)) {
        throw new InvalidParameterError(`Unknown section. Supported values: ${Object.keys(sections).join(', ')}`);
    }
    const [name, path] = sections[type];
    const link = new URL(path, origin).href;
    const title = `厦门大学经济学院 - ${name}`;
    const feed = { title, link, language: 'zh-CN' as const };
    if (type === 'jpkc' || type === 'jwhz') {
        const response = await ofetch(link);
        const $ = load(response);
        const item =
            type === 'jpkc'
                ? getCourses($, link)
                : $('#vsb_content')
                      .toArray()
                      .map((element) => ({ title, link, description: $(element).html() }));
        return { ...feed, item };
    }

    // Combine the two current lists instead of downloading the entire calendar archive.
    const list = type === 'xsrl' ? (await Promise.all([getArticles(origin + sections.xsjz[1]), getArticles(origin + sections.xshy[1])])).flat() : await getArticles(link);
    const item = await pMap(list, addArticleDetails, { concurrency: 3 });
    return { ...feed, item };
}
