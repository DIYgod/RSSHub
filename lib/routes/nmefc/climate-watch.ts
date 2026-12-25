import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { compareDates, parseDate } from '@/utils/time';

const names = {
    eenn: '厄尔尼诺监测月报',
    qq: '全球海洋气候监测月报',
    zg: '中国海洋气候监测月报',
    zw: '海洋与中国气候展望',
    GOTHCM: '全球海温和热含量监测',
};

export const route: Route = {
    path: '/climate-watch',
    categories: ['forecast'],
    example: '/nmefc/climate-watch',
    radar: [
        {
            source: ['www.nmefc.cn/climateWatch'],
            target: '/climate-watch',
        },
    ],
    name: '气候监测',
    maintainers: ['pseudoyu'],
    handler,
    url: 'www.nmefc.cn/climateWatch',
};

async function handler() {
    // The page lists five series, each with the issues of its latest year.
    const response = await ofetch('https://www.oceanguide.org.cn/hyyj2/climate/watchData', {
        method: 'POST',
        // The API answers in XML unless JSON is asked for.
        headers: {
            accept: 'application/json',
        },
    });

    const items = response.obj
        .flatMap(({ type, data }) =>
            data.map((item): DataItem => ({
                title: `${names[type]} ${item.bizDate}年${item.name}`,
                link: item.url.url,
                pubDate: parseDate(item.createDate, 8),
                category: [names[type]],
                enclosure_url: item.url.url,
                enclosure_type: 'application/pdf',
            }))
        )
        .toSorted((a, b) => compareDates(b.pubDate, a.pubDate));

    return {
        title: '气候监测 - 国家海洋环境预报中心',
        link: 'https://www.nmefc.cn/climateWatch',
        item: items,
    };
}
