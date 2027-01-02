import { renderToString } from 'hono/jsx/dom/server';
import pMap from 'p-map';

import type { DataItem, Route } from '@/types';
import cache from '@/utils/cache';
import got from '@/utils/got';
import { parseDate } from '@/utils/time';

export const route: Route = {
    path: '/projectdynamic/:type?/:stage?/:status?',
    categories: ['finance'],
    example: '/szse/projectdynamic',
    parameters: { type: '类型，见下表，默认为IPO', stage: '阶段，见下表，默认为全部', status: '状态，见下表，默认为全部' },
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
            source: ['www.szse.cn/listing/projectdynamic/ipo/index.html'],
            target: '/projectdynamic/1',
        },
        {
            source: ['www.szse.cn/listing/projectdynamic/refinance/index.html'],
            target: '/projectdynamic/2',
        },
        {
            source: ['www.szse.cn/listing/projectdynamic/reproperty/index.html'],
            target: '/projectdynamic/3',
        },
    ],
    name: '创业板项目动态',
    maintainers: ['nczitzk'],
    handler,
    url: 'www.szse.cn/listing/projectdynamic/ipo/index.html',
    description: `类型

| IPO | 再融资 | 重大资产重组 |
| --- | ------ | ------------ |
| 1   | 2      | 3            |

阶段

| 全部 | 受理 | 问询 | 上市委会议 |
| ---- | ---- | ---- | ---------- |
| 0    | 10   | 20   | 30         |

| 提交注册 | 注册结果 | 中止 | 终止 |
| -------- | -------- | ---- | ---- |
| 35       | 40       | 50   | 60   |

状态

| 全部 | 新受理 | 已问询 | 通过 | 未通过 |
| ---- | ------ | ------ | ---- | ------ |
| 0    | 20     | 30     | 45   | 44     |

| 暂缓审议 | 复审通过 | 复审不通过 | 提交注册 |
| -------- | -------- | ---------- | -------- |
| 46       | 56       | 54         | 60       |

| 注册生效 | 不予注册 | 补充审核 | 终止注册 |
| -------- | -------- | -------- | -------- |
| 70       | 74       | 78       | 76       |

| 中止 | 审核不通过 | 撤回 |
| ---- | ---------- | ---- |
| 80   | 90         | 95   |`,
};

async function handler(ctx) {
    const typeMap = {
        1: 'IPO',
        2: '再融资',
        3: '重大资产重组',
    };

    const typePaths = {
        1: 'ipo',
        2: 'refinance',
        3: 'reproperty',
    };

    const stageMap = {
        10: '受理',
        20: '问询',
        30: '上市委会议',
        35: '提交注册',
        40: '注册结果',
        50: '中止',
        60: '终止',
    };

    const statusMap = {
        20: '新受理',
        30: '已问询',
        45: '通过',
        44: '未通过',
        46: '暂缓审议',
        56: '复审通过',
        54: '复审不通过',
        60: '提交注册',
        70: '注册生效',
        74: '不予注册',
        78: '补充审核',
        76: '终止注册',
        80: '中止',
        90: '审核不通过',
        95: '撤回',
    };

    const type = ctx.req.param('type') ?? '1';
    const stage = ctx.req.param('stage') ?? '0';
    const status = ctx.req.param('status') ?? '0';

    const rootUrl = 'https://www.szse.cn';
    const typeUrl = `${rootUrl}/listing/projectdynamic/${typePaths[type]}`;
    const apiUrl = `${rootUrl}/api/ras/projectrends/query?bizType=${type}${stage === '0' ? '' : `&stage=${stage}`}${status === '0' ? '' : `&status=${status}`}&pageIndex=0&pageSize=20`;

    const response = await got({
        method: 'get',
        url: apiUrl,
    });

    let items: Array<DataItem & { title: string; link: string }> = response.data.data.map((item) => ({
        title: String(item.prjid),
        link: `${rootUrl}/api/ras/projectrends/details?id=${item.prjid}`,
    }));

    items = await pMap(
        items,
        (item) =>
            cache.tryGet(item.link, async () => {
                const detailResponse = await got({
                    method: 'get',
                    url: item.link,
                });

                const data = detailResponse.data.data;
                const current = JSON.parse(data.pjdot)['-1'];

                item.link = `${typeUrl}/detail/index.html?id=${item.title}`;
                item.title = `[${data.prjst}] ${data.cmpnm} (${data.cmpsnm})- ${data.csrcind}`;

                item.description = renderDescription(data, current, typeUrl);

                item.pubDate = parseDate(current.startTime, 'YYYY-MM-DD HH:mm:ss', 8);

                return item;
            }),
        { concurrency: 3 }
    );

    return {
        title: `${typeMap[type]}项目动态${status === '0' ? (stage === '0' ? '' : ` (${stageMap[stage]}) `) : ` (${statusMap[status]}) `} - 创业板发行上市审核信息公开网站 - 深圳证券交易所`,
        link: `${typeUrl}/index.html`,
        item: items,
    };
}

const renderDescription = (data, current, typeUrl): string =>
    renderToString(
        <>
            <h1>{data.cmpnm}</h1>
            <p></p>
            {current.startTime} {current.name}
            <h2>项目基本信息</h2>
            <table>
                <tbody>
                    <tr>
                        <td className="title">公司全称</td>
                        <td className="info">{data.cmpnm}</td>
                        <td className="title">公司简称</td>
                        <td className="info">{data.cmpsnm}</td>
                    </tr>
                    <tr>
                        <td className="title">受理日期</td>
                        <td className="info">{data.acptdt}</td>
                        <td className="title">更新日期</td>
                        <td className="info">{data.updtdt}</td>
                    </tr>
                    <tr>
                        <td className="title">审核状态</td>
                        <td className="info">{data.prjst}</td>
                        <td className="title">预计融资金额(亿元)</td>
                        <td className="info">{data.maramt}</td>
                    </tr>
                    <tr>
                        <td className="title">保荐机构</td>
                        <td className="info">
                            <a target="_blank" href={`${typeUrl}/index.html?keywords=${data.sprinst}`}>
                                {data.sprinst}
                            </a>
                        </td>
                        <td className="title">保荐代表人</td>
                        <td className="info">
                            <span>{data.sprrep}</span>
                        </td>
                    </tr>
                    <tr>
                        <td className="title">会计师事务所</td>
                        <td className="info">
                            <a target="_blank" href={`${typeUrl}/index.html?keywords=${data.acctfm}`}>
                                {data.acctfm}
                            </a>
                        </td>
                        <td className="title">签字会计师</td>
                        <td className="info">{data.acctsgnt}</td>
                    </tr>
                    <tr>
                        <td className="title">律师事务所</td>
                        <td className="info">
                            <a target="_blank" href={`${typeUrl}/index.html?keywords=${data.lawfm}`}>
                                {data.lawfm}
                            </a>
                        </td>
                        <td className="title">签字律师</td>
                        <td className="info">{data.lglsgnt}</td>
                    </tr>
                    <tr>
                        <td className="title">评估机构</td>
                        <td className="info">{data.evalinst}</td>
                        <td className="title">签字评估师</td>
                        <td className="info">{data.evalsgnt}</td>
                    </tr>
                    <tr>
                        <td className="title">最近一期审计基准日</td>
                        <td className="info" colspan={3}>
                            {data.lastestAuditEndDate}
                        </td>
                    </tr>
                </tbody>
            </table>
        </>
    );
