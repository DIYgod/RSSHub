export function getChannelPostGuid(link?: string): string | undefined {
    const post = link?.match(/^https:\/\/(?:t|telegram)\.me\/(?:s\/)?(\w+)\/(\d+)\/?(?:[?#].*)?$/i);
    return post ? `https://t.me/${post[1].toLowerCase()}/${post[2]}` : undefined;
}
