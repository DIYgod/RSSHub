import type { Route } from '@/types';

export const route: Route = {
    path: '/kydt',
    categories: ['university'],
    example: '/xmu/kydt',
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: '科研动态',
    maintainers: ['linsenwang'],
    handler,
};

// Research news moved to the School of Economics route, keep this path working for existing subscriptions
function handler(ctx) {
    ctx.set('redirect', `/xmu/soe/kxyj/kydt${new URL(ctx.req.url).search}`);
    return null;
}
