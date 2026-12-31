import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

// Indexed by the documented type code
const jobTypes = ['其他', '研发', '测试', '数据', '算法', '前端', '产品', '运营'];

export const route: Route = {
    path: '/jobcenter/:recruitType?/:city?/:type?/:order?/:latest?',
    categories: ['bbs'],
    example: '/nowcoder/jobcenter/1/北京/1/1/true',
    parameters: {
        recruitType: '招聘分类，`1` 指 实习广场，`2` 指 社招广场，默认为 `1`',
        city: '所在城市，如 `北京`，若空则为 `全国`',
        type: '职位类型，可选职位代码见下表，也可直接填写关键词，如 `测试开发`，若空则为 `全部`',
        order: '排序参数，`1` 指 最新发布，若空则为 `默认`',
        latest: '是否仅查看最近一周，可选 `true` 和 `false`，默认为 `false`',
    },
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    radar: [
        {
            source: ['nowcoder.com/'],
            target: '/jobcenter',
        },
    ],
    name: '实习广场 & 社招广场',
    maintainers: ['nczitzk'],
    handler,
    url: 'nowcoder.com/',
    description: `职位类型代码见下表：

| 研发 | 测试 | 数据 | 算法 | 前端 | 产品 | 运营 |
| ---- | ---- | ---- | ---- | ---- | ---- | ---- |
| 1    | 2    | 3    | 4    | 5    | 6    | 7    |`,
};

async function handler(ctx) {
    const { recruitType, city, type, order, latest } = ctx.req.param();
    const isSocial = recruitType === '2';
    const onlyLatest = latest === 'true';
    const newestFirst = onlyLatest || Boolean(order && order !== '0');

    const response = await ofetch('https://www.nowcoder.com/np-api/u/job/square-search', {
        method: 'POST',
        body: new URLSearchParams({
            recruitType: isSocial ? '3' : '2',
            jobCity: city ?? '',
            query: jobTypes[type] ?? type ?? '',
            order: newestFirst ? '1' : '0',
            page: '1',
            // The API does not strictly sort by publish time, so get all it offers (300 at most) to find the newest
            pageSize: newestFirst ? '300' : '50',
        }),
    });
    if (response.code !== 0) {
        throw new Error(`接口错误，错误代码:${response.code},错误原因:${response.msg}`);
    }

    const oneWeekAgo = Temporal.Now.instant().subtract({ hours: 24 * 7 }).epochMilliseconds;
    const jobs = (response.data.datas ?? [])
        .map(({ data }) => data)
        // Results may be mixed with external postings that have no job page
        .filter((job) => job.jobName && (!onlyLatest || job.createTime > oneWeekAgo));
    if (newestFirst) {
        jobs.sort((a, b) => b.createTime - a.createTime);
    }

    const items = jobs.slice(0, 50).map((job) => {
        const company = job.recommendInternCompany?.companyName;
        const { infos, requirements } = JSON.parse(job.ext || '{}');
        return {
            title: company ? `${company} | ${job.jobName}` : job.jobName,
            link: `https://www.nowcoder.com/jobs/detail/${job.id}`,
            author: company,
            category: [job.jobCity, ...(job.jobKeys?.split(',') ?? [])].filter(Boolean),
            pubDate: parseDate(job.createTime),
            description: [infos, requirements]
                .filter(Boolean)
                .map((text) => `<p>${text.replaceAll('\n', '<br>')}</p>`)
                .join(''),
        };
    });

    return {
        title: `${isSocial ? '社招广场' : '实习广场'} - 牛客网`,
        link: `https://www.nowcoder.com/jobs/${isSocial ? 'fulltime' : 'intern'}/center`,
        item: items,
    };
}
