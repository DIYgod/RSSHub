import type { Context } from 'hono';

import type { Route } from '@/types';
import { ViewType } from '@/types';
import { getRouteLimit } from '@/utils/route-limit';
import { parseDate } from '@/utils/time';

import type { Block } from './utils';
import { portableTextProjection, postUrl, querySanity, render, renderBlocks, rootUrl } from './utils';

interface Story {
    title?: string;
    link?: string;
    // set for stories that reference a blog post
    slug?: string;
    publishedAt?: string;
    excerpt?: string;
    description?: Block[] | null;
}

interface Issue {
    title: string;
    slug: string;
    publishedAt: string;
    body?: Block[] | null;
    blog?: Array<Story | null> | null;
    questions?: Array<Story | null> | null;
    links?: Array<Story | null> | null;
    signOff?: Block[] | null;
}

export const route: Route = {
    path: '/newsletter',
    name: 'The Overflow Newsletter',
    url: 'stackoverflow.blog/newsletter/',
    example: '/stackoverflow-blog/newsletter',
    categories: ['programming'],
    view: ViewType.Articles,
    maintainers: ['Rjnishant530'],
    description: 'Full issues of The Overflow, the weekly Stack Overflow newsletter: the editorial intro, stories from the blog, interesting questions and links from around the web.',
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
            source: ['stackoverflow.blog/newsletter/', 'stackoverflow.blog/newsletter/:slug'],
            target: '/newsletter',
        },
    ],
    handler,
};

const storyProjection = `{ title, link, description[]${portableTextProjection} }`;

const storyLink = (story: Story) => (story.slug && story.publishedAt ? postUrl(story.slug, story.publishedAt) : story.link);

const Section = ({ heading, stories }: { heading: string; stories?: Array<Story | null> | null }) => {
    const list = (stories ?? []).filter((story): story is Story => Boolean(story?.title));
    if (!list.length) {
        return null;
    }
    return (
        <>
            <h2>{heading}</h2>
            {list.map((story) => {
                const link = storyLink(story);
                return (
                    <>
                        <h3>{link ? <a href={link}>{story.title}</a> : story.title}</h3>
                        {story.description?.length ? renderBlocks(story.description) : story.excerpt ? <p>{story.excerpt}</p> : null}
                    </>
                );
            })}
        </>
    );
};

async function handler(ctx: Context) {
    const limit = getRouteLimit(ctx, 20);
    const link = `${rootUrl}/newsletter/`;

    const issues = await querySanity<Issue[]>(
        `*[_type == "newsletterOverflow" && defined(slug.current) && publishedAt <= now()] | order(publishedAt desc)[0...$limit]{
            title,
            "slug": slug.current,
            publishedAt,
            body[]${portableTextProjection},
            "blog": blog[]{
                _type == "reference" => @->{ title, "slug": slug.current, publishedAt, excerpt },
                _type != "reference" => ${storyProjection}
            },
            "questions": questions[]->${storyProjection},
            "links": links[]->${storyProjection},
            "signOff": sign_off[]${portableTextProjection}
        }`,
        { limit }
    );

    const item = issues.map((issue) => ({
        title: issue.title,
        link: `${link}${issue.slug}/`,
        description: render(
            <>
                {renderBlocks(issue.body ?? [])}
                <Section heading="From the blog" stories={issue.blog} />
                <Section heading="Interesting questions" stories={issue.questions} />
                <Section heading="Links from around the web" stories={issue.links} />
                {issue.signOff?.length ? (
                    <>
                        <hr />
                        {renderBlocks(issue.signOff)}
                    </>
                ) : null}
            </>
        ),
        pubDate: parseDate(issue.publishedAt),
    }));

    return {
        title: 'The Overflow Newsletter - Stack Overflow Blog',
        description: 'An email rounding up the best news, entertainment, and culture from the world of software development.',
        link,
        language: 'en' as const,
        item,
    };
}
