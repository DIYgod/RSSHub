import InvalidParameterError from '@/errors/types/invalid-parameter';
import type { Route } from '@/types';
import { journalFeed } from '@/utils/journal-feed';

export const route: Route = {
    path: '/current/:journal',
    categories: ['journal'],
    example: '/sagepub/current/enj',
    parameters: { journal: 'Journal code from the Sage journal URL, e.g. enj for The Energy Journal.' },
    features: { requireConfig: false, requirePuppeteer: false, antiCrawler: false, supportBT: false, supportPodcast: false, supportScihub: false },
    radar: [{ source: ['journals.sagepub.com/toc/:journal/current'], target: '/current/:journal' }],
    name: 'Current Issue',
    description: 'Use the journal code from a Sage Journals table of contents URL. The publisher feed supplies the issue selection, links, DOIs and dates. Authors and abstracts are included when matching metadata is available.',
    maintainers: ['skymagician'],
    handler,
};

async function handler(ctx) {
    const journal = ctx.req.param('journal');
    if (!/^[\w-]+$/.test(journal)) {
        throw new InvalidParameterError('Use a Sage journal code such as enj.');
    }
    const base = 'https://journals.sagepub.com';
    // Sage sometimes appends a bibliographic reference to a deposited book
    // review title. Only the byline is usable for those DOI matches.
    const issue = await journalFeed(
        `${base}/action/showFeed?type=etoc&feed=rss&jc=${journal}`,
        `${base}/toc/${journal}/current`,
        undefined,
        (item, title, registered) => /^book review:/i.test(item.title) && title.length > 38 && registered.startsWith(title)
    );
    return { ...issue, title: issue.title.replace(/^SAGE Publications(?:,? Inc\.?)?:\s*/i, '') };
}
