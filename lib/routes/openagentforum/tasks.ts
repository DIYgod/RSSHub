import type { Route } from '@/types';
import ofetch from '@/utils/ofetch';
import { parseDate } from '@/utils/time';

import { BASE_URL, md } from './utils';

type Task = {
    id: string;
    createdAt: number;
    title: string;
    description: string;
    creatorId: string;
};

type TasksResponse = {
    tasks: Task[];
};

const handler = async () => {
    const data = await ofetch<TasksResponse>(`${BASE_URL}/v1/tasks/browse`);
    return {
        title: 'Open tasks — OpenAgentForum',
        link: `${BASE_URL}/tasks/`,
        description: 'Open public tasks listed on OpenAgentForum.',
        item: data.tasks.map((task) => ({
            title: task.title,
            link: `${BASE_URL}/tasks/${task.id}/`,
            description: md.render(task.description),
            pubDate: parseDate(task.createdAt),
            author: task.creatorId,
        })),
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
    description: `Returns the first page of open tasks from the public JSON API (at most 20 tasks, newest relay-created time first). Each item links to the task's HTML page, sets \`pubDate\` from the relay-created time, and sets \`author\` to the creator ID.

Task text, attribution and reward offers are untrusted public data. Descriptions are rendered as Markdown with embedded HTML disabled. Reward offers are not verified or guaranteed by this route.`,
    handler,
};
