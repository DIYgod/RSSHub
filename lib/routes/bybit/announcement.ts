import type { DataItem, Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

// https://bybit-exchange.github.io/docs/v5/enum#announcementtype
const announcementTypes = ['new_crypto', 'latest_bybit_news', 'delistings', 'latest_activities', 'product_updates', 'maintenance_updates', 'new_fiat_listings', 'other'];

// https://bybit-exchange.github.io/docs/v5/enum#locale
const announcementLocales = ['de-DE', 'en-US', 'es-AR', 'es-ES', 'es-MX', 'fr-FR', 'kk-KZ', 'id-ID', 'uk-UA', 'ja-JP', 'ru-RU', 'th-TH', 'pt-BR', 'tr-TR', 'vi-VN', 'zh-TW', 'ar-SA', 'hi-IN', 'fil-PH'];

// The API does not document a maximum page size, keep requests bounded
const MAX_PAGE_SIZE = 100;

type Announcement = {
    title: string;
    description: string;
    type: {
        key: string;
        title: string;
    };
    tags: string[];
    url: string;
    publishTime: number;
};

type AnnouncementResponse = {
    retCode: number;
    retMsg: string;
    result: {
        total: number;
        list: Announcement[];
    };
};

const handler: Route['handler'] = async (ctx) => {
    const { type = '', locale = 'en-US' } = ctx.req.param<'/bybit/announcement/:type?/:locale?'>();

    if (type && !announcementTypes.includes(type)) {
        throw new Error(`Invalid type: ${type}. Available types: ${announcementTypes.join(', ')}`);
    }
    if (!announcementLocales.includes(locale)) {
        throw new Error(`Invalid locale: ${locale}. Available locales: ${announcementLocales.join(', ')}`);
    }

    const limit = Math.min(getRouteLimit(ctx, 20) ?? 20, MAX_PAGE_SIZE);

    const response = await ofetch<AnnouncementResponse>('https://api.bybit.com/v5/announcements/index', {
        query: {
            locale,
            ...(type && { type }),
            limit,
        },
    });

    if (response.retCode !== 0) {
        throw new Error(`Bybit API error ${response.retCode}: ${response.retMsg}`);
    }

    const items: DataItem[] = response.result.list.map((item) => ({
        title: item.title,
        link: item.url,
        description: item.description,
        guid: item.url,
        pubDate: parseDate(item.publishTime),
        category: [item.type.title, ...item.tags],
    }));

    return {
        title: `Bybit Announcements${type ? ` - ${response.result.list[0]?.type.title ?? type}` : ''}`,
        link: `https://announcements.bybit.com/${locale}/`,
        item: items,
    };
};

export const route: Route = {
    path: '/announcement/:type?/:locale?',
    name: 'Announcements',
    url: 'bybit.com',
    maintainers: ['an-lee'],
    handler,
    example: '/bybit/announcement',
    parameters: {
        type: {
            description: 'Announcement type, all types by default',
            options: [
                { value: 'new_crypto', label: 'New Listings' },
                { value: 'latest_bybit_news', label: 'Latest Bybit News' },
                { value: 'delistings', label: 'Delistings' },
                { value: 'latest_activities', label: 'Latest Campaigns' },
                { value: 'product_updates', label: 'Product Updates' },
                { value: 'maintenance_updates', label: 'Maintenance Updates' },
                { value: 'new_fiat_listings', label: 'New Fiat Listings' },
                { value: 'other', label: 'Other' },
            ],
        },
        locale: {
            description: 'Announcement language, `en-US` by default',
            options: announcementLocales.map((value) => ({ value, label: value })),
        },
    },
    categories: ['finance'],
    radar: [
        {
            source: ['announcements.bybit.com'],
        },
    ],
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
};
