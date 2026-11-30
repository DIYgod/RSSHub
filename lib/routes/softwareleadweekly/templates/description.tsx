import { renderToString } from 'hono/jsx/dom/server';

export interface Post {
    title: string;
    url: string;
    summary?: string;
    timeToRead?: number;
}

export interface Section {
    title: string;
    posts: Post[];
}

export const renderDescription = (sections: Section[]): string =>
    renderToString(
        <>
            {sections.map((section) => (
                <>
                    <h2>{section.title}</h2>
                    {section.posts.map((post) => (
                        <>
                            <h3>
                                <a href={post.url}>{post.title}</a>
                            </h3>
                            {post.timeToRead ? (
                                <p>
                                    <em>{post.timeToRead} minutes read.</em>
                                </p>
                            ) : null}
                            {post.summary && <p>{post.summary}</p>}
                        </>
                    ))}
                </>
            ))}
        </>
    );
