import { renderToString } from 'hono/jsx/dom/server';

export interface HeroVideo {
    src: string;
    poster?: string;
}

export const renderHeroVideos = (videos: HeroVideo[]): string => {
    if (videos.length === 0) {
        return '';
    }

    return renderToString(
        <>
            {videos.map((video) => (
                <video controls src={video.src} poster={video.poster} />
            ))}
        </>
    );
};

export const renderFallbackDescription = (summary: string): string => (summary ? renderToString(<p>{summary}</p>) : '');
