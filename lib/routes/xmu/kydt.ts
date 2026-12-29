import type { Route } from '@/types';

import { getFeed } from './soe';

export const route: Route = {
    path: '/kydt',
    categories: ['university'],
    example: '/xmu/kydt',
    name: '经济学院科研动态',
    maintainers: ['linsenwang'],
    description: '保留原订阅地址，内容与 `/xmu/soe/kxyj/kydt` 相同。',
    handler: () => getFeed('kxyj/kydt'),
};
