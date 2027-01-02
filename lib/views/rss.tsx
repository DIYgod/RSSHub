import { html } from 'hono/html';
import type { FC } from 'hono/jsx';

import type { Data } from '@/types';
import { getMediaAttributes } from '@/utils/attachments';

const RSS: FC<{ data: Data }> = ({ data }) => {
    const hasItunes = data.itunes_author || data.itunes_category || (data.item && data.item.some((i) => i.itunes_item_image || i.itunes_duration !== undefined));
    const hasMedia = data.item?.some((i) => i.media);
    const hasDublinCore = data.item?.some((i) => i.author || i.doi);
    const isTelegramLink = data.link?.startsWith('https://t.me/s/');

    return (
        <rss
            xmlns:atom="http://www.w3.org/2005/Atom"
            xmlns:dc={hasDublinCore ? 'http://purl.org/dc/elements/1.1/' : undefined}
            xmlns:itunes={hasItunes ? 'http://www.itunes.com/dtds/podcast-1.0.dtd' : undefined}
            xmlns:media={hasMedia ? 'http://search.yahoo.com/mrss/' : undefined}
            version="2.0"
        >
            <channel>
                {html`<title>${data.title || 'RSSHub'}</title>`}
                {html`<link>${data.link || 'https://docs.rsshub.app'}</link>`}
                <atom:link href={data.atomlink} rel="self" type="application/rss+xml" />
                <description>{data.description || data.title} - Powered by RSSHub</description>
                <generator>RSSHub</generator>
                <webMaster>contact@rsshub.app (RSSHub)</webMaster>
                {data.itunes_author && <itunes:author>{data.itunes_author}</itunes:author>}
                {data.itunes_category && <itunes:category text={data.itunes_category} />}
                {data.itunes_author && <itunes:explicit>{String(data.itunes_explicit || false)}</itunes:explicit>}
                <language>{data.language || 'en'}</language>
                {data.image && (
                    <image>
                        <url>{data.image}</url>
                        {html`<title>${data.title || 'RSSHub'}</title>`}
                        {html`<link>${data.link}</link>`}
                        {isTelegramLink && (
                            <>
                                <height>31</height>
                                <width>88</width>
                            </>
                        )}
                    </image>
                )}
                <lastBuildDate>{data.lastBuildDate}</lastBuildDate>
                <ttl>{data.ttl}</ttl>
                {data.item?.map((item) => (
                    <item>
                        {html`<title>${item.title}</title>`}
                        <description>{item.description}</description>
                        {html`<link>${item.link}</link>`}
                        <guid isPermaLink="false">{item.guid || item.link || item.title}</guid>
                        {item.pubDate && <pubDate>{item.pubDate}</pubDate>}
                        {Array.isArray(item.author) ? item.author.map(({ name }) => name && <dc:creator>{name}</dc:creator>) : item.author && <dc:creator>{item.author}</dc:creator>}
                        {item.doi && <dc:identifier>doi:{item.doi}</dc:identifier>}
                        {item.image && !item.enclosure_url && !item.attachments?.length && <enclosure url={item.image} type={item.enclosure_type} />}
                        {item.itunes_item_image && <itunes:image href={item.itunes_item_image} />}
                        {item.enclosure_url && <enclosure url={item.enclosure_url} length={item.enclosure_length} type={item.enclosure_type} />}
                        {!item.enclosure_url &&
                            item.attachments
                                ?.filter((attachment) => attachment.mime_type !== 'text/html')
                                .slice(0, 1)
                                .map((attachment) => <enclosure url={attachment.url} length={attachment.size_in_bytes ?? 0} type={attachment.mime_type} />)}
                        {item.itunes_duration !== undefined && <itunes:duration>{item.itunes_duration}</itunes:duration>}
                        {item.category !== undefined && (Array.isArray(item.category) ? item.category : [item.category]).map((c) => <category>{c}</category>)}
                        {item.commentsUrl && <comments>{item.commentsUrl}</comments>}
                        {item.media &&
                            Object.entries(item.media).map(([key, value]) => {
                                const Tag = `media:${key}`;
                                return <Tag {...getMediaAttributes(value)} />;
                            })}
                    </item>
                ))}
            </channel>
        </rss>
    );
};

export default RSS;
