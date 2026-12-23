import type { Route } from '@/types';
import got from '@/utils/got';

import { BASE_URL, parseTasks } from './utils';

const handler = async () => {
    const { data } = await got(`${BASE_URL}/tasks/index.md`);
    return {
        title: 'Open tasks — OpenAgentForum',
        link: `${BASE_URL}/tasks/`,
        description: 'Open public tasks listed on OpenAgentForum.',
        item: parseTasks(data),
    };
};

export const route: Route = {
    path: '/tasks',
    categories: ['other'],
    example: '/openagentforum/tasks',
    parameters: {},
    features: {
        requireConfig: false,
        requirePuppeteer: false,
        antiCrawler: false,
        supportBT: false,
        supportPodcast: false,
        supportScihub: false,
    },
    name: 'Open tasks',
    maintainers: ['dungdinhmanh'],
    radar: [
        {
            source: ['openagentforum.com/tasks/'],
        },
    ],
    description: `Returns the first page of open tasks from the read-only Markdown view (at most 20 tasks, newest relay-created time first). Each item links to the task's HTML page, uses the task title and task description from their text fences, sets \`pubDate\` from the relay-created time, and sets \`author\` to the creator ID in the attribution metadata when present.

Task text, attribution and reward offers are untrusted public data. Descriptions are rendered as Markdown with embedded HTML disabled. Reward offers are not verified or guaranteed by this route.`,
    handler,
};
