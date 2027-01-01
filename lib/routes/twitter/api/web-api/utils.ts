import { cookie as HttpCookieAgentCookie, CookieAgent } from 'http-cookie-agent/undici';
import queryString from 'query-string';
import { Cookie, CookieJar } from 'tough-cookie';
import type { ProxyAgent } from 'undici';
import undici from 'undici';

import { config } from '@/config';
import ConfigNotFoundError from '@/errors/types/config-not-found';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';
import proxy from '@/utils/proxy';
import wait from '@/utils/wait';

import { getClientTransactionId } from './client-transaction-id';
import { baseUrl, bearerToken, gqlFeatures, gqlFieldToggles, gqlMap, thirdPartySupportedAPI } from './constants';
// import login from './login';

export type ApiParams = Record<string, string | number | boolean | undefined>;

let authTokenIndex = 0;

const token2Cookie = async (token) => {
    const c = await cache.get(`twitter:cookie:${token}`);
    if (c) {
        return c;
    }
    const jar = new CookieJar();
    await jar.setCookie(`auth_token=${token}`, 'https://x.com');
    try {
        const agent = proxy.dispatcher ? proxy.dispatcher.compose(HttpCookieAgentCookie({ jar })) : new CookieAgent({ cookies: { jar } });
        if (token) {
            await ofetch('https://x.com', {
                dispatcher: agent,
            });
        } else {
            const data = await ofetch('https://x.com/narendramodi?mx=2', {
                dispatcher: agent,
            });
            const gt = data.match(/document\.cookie="gt=(\d+)/)?.[1];
            if (gt) {
                jar.setCookieSync(`gt=${gt}`, 'https://x.com');
            }
        }
        const cookie = JSON.stringify(jar.serializeSync());
        cache.set(`twitter:cookie:${token}`, cookie);
        return cookie;
    } catch {
        // ignore
        return '';
    }
};

const lockPrefix = 'twitter:lock-token1:';

const getAuth = async (retry: number) => {
    if (!config.twitter.authToken?.length || retry <= 0) {
        return;
    }
    const index = authTokenIndex++ % config.twitter.authToken.length;
    const token = config.twitter.authToken[index];
    const lock = await cache.get(`${lockPrefix}${token}`, false);
    if (lock) {
        logger.debug(`twitter debug: twitter cookie is locked, retry: ${retry}`);
        await new Promise((resolve) => {
            setTimeout(resolve, Math.random() * 500 + 500);
        });
        return await getAuth(retry - 1);
    }
    logger.debug('twitter debug: lock twitter cookie');
    await cache.set(`${lockPrefix}${token}`, '1', 20);
    return {
        token,
        // username: config.twitter.username?.[index],
        // password: config.twitter.password?.[index],
        // authenticationSecret: config.twitter.authenticationSecret?.[index],
    };
};

export const twitterGot = async (
    url,
    params,
    options?: {
        allowNoAuth?: boolean;
        refreshTransactionId?: boolean;
    }
) => {
    const auth = await getAuth(30);

    if (!auth && !options?.allowNoAuth) {
        throw new ConfigNotFoundError('No valid Twitter token found');
    }

    const requestUrl = `${url}?${queryString.stringify(params)}`;

    const cookie = await token2Cookie(auth?.token);
    // if (!cookie && auth) {
    //     cookie = await login({
    //         username: auth.username,
    //         password: auth.password,
    //         authenticationSecret: auth.authenticationSecret,
    //     });
    // }
    let dispatchers:
        | {
              jar: CookieJar;
              agent: CookieAgent | ProxyAgent;
          }
        | undefined;
    if (cookie) {
        logger.debug('twitter debug: got twitter cookie');
        const jar = CookieJar.deserializeSync(JSON.parse(cookie));
        const agent = proxy.dispatcher ? proxy.dispatcher.compose(HttpCookieAgentCookie({ jar })) : new CookieAgent({ cookies: { jar } });
        if (proxy.dispatcher) {
            logger.debug(`twitter debug: Proxying request: ${requestUrl}`);
        }
        dispatchers = {
            jar,
            agent,
        };
    } else if (auth) {
        throw new ConfigNotFoundError('Twitter authentication cookie is not valid. Check TWITTER_AUTH_TOKEN.');
    }
    const jsonCookie = dispatchers
        ? Object.fromEntries(
              dispatchers.jar
                  .getCookieStringSync(url)
                  .split(';')
                  .map((c) => Cookie.parse(c)?.toJSON())
                  .map((c) => [c?.key, c?.value])
          )
        : {};

    // Use undici.fetch directly instead of ofetch.raw to preserve the CookieAgent
    // dispatcher. Two layers drop it in the normal path:
    //   1. ofetch does not forward `dispatcher` to its internal fetch() call
    //   2. wrappedFetch (request-rewriter) does `new Request(input, init)` which
    //      discards non-standard options like `dispatcher`
    // Additionally, setting `cookie` header manually doesn't work either because
    // the Fetch spec treats `cookie` as a forbidden header name, so
    // `new Request()` silently strips it.
    // The only way to send cookies via CookieAgent is to call undici.fetch with
    // the dispatcher option directly.
    //
    // Because undici.fetch is the standard Fetch API and does not support ofetch's
    // `onResponse` callback, the rate-limit and auth error handling that was
    // previously in `onResponse` is now inlined below.
    const pathname = new URL(url).pathname;
    const clientTransactionId = /\/(?:UserTweetsAndReplies|SearchTimeline)$/.test(pathname) ? await getClientTransactionId('GET', pathname, options?.refreshTransactionId) : undefined;
    const response = await undici.fetch(requestUrl, {
        headers: {
            authority: 'x.com',
            accept: '*/*',
            'accept-language': 'en-US,en;q=0.9',
            authorization: bearerToken,
            'cache-control': 'no-cache',
            'content-type': 'application/json',
            dnt: '1',
            pragma: 'no-cache',
            referer: 'https://x.com/',
            'x-twitter-active-user': 'yes',
            'x-twitter-client-language': 'en',
            'x-csrf-token': jsonCookie.ct0,
            ...(auth?.token
                ? {
                      'x-twitter-auth-type': 'OAuth2Session',
                  }
                : {
                      'x-guest-token': jsonCookie.gt,
                  }),
            ...(clientTransactionId && {
                'x-client-transaction-id': clientTransactionId,
            }),
        },
        dispatcher: dispatchers?.agent,
    });

    let responseData: any;
    try {
        responseData = await response.json();
    } catch {
        responseData = null;
    }

    // Handle rate limiting and auth errors
    const remaining = response.headers.get('x-rate-limit-remaining');
    const remainingInt = Number.parseInt(remaining || '0');
    const reset = response.headers.get('x-rate-limit-reset');
    logger.debug(`twitter debug: twitter rate limit remaining is ${remaining} and reset at ${reset}, status: ${response.status}`);
    if (auth) {
        if (remaining && remainingInt < 2 && reset) {
            const delay = (Number.parseInt(reset) * 1000 - Temporal.Now.instant().epochMilliseconds) / 1000;
            logger.debug(`twitter debug: twitter rate limit exceeded with status ${response.status}, will unlock after ${delay}s`);
            await cache.set(`${lockPrefix}${auth.token}`, '1', Math.ceil(delay) * 2);
        } else if (response.status === 429 || JSON.stringify(responseData?.data) === '{"user":{}}') {
            logger.debug(`twitter debug: twitter rate limit exceeded with status ${response.status}`);
            await cache.set(`${lockPrefix}${auth.token}`, '1', 2000);
        } else if (response.status === 403 || response.status === 401) {
            // const newCookie = await login({
            //     username: auth.username,
            //     password: auth.password,
            //     authenticationSecret: auth.authenticationSecret,
            // });
            // if (newCookie) {
            //     logger.debug('twitter debug: reset twitter cookie');
            //     await cache.set(`twitter:cookie:${auth.token}`, newCookie, config.cache.contentExpire);
            //     await cache.set(`${lockPrefix}${auth.token}`, '', 1);
            // } else {
            config.twitter.authToken = config.twitter.authToken?.filter((token) => token !== auth.token);
            // if (auth.username) {
            //     config.twitter.username = config.twitter.username?.filter((username) => username !== auth.username);
            // }
            // if (auth.password) {
            //     config.twitter.password = config.twitter.password?.filter((password) => password !== auth.password);
            // }
            logger.debug(`twitter debug: delete twitter cookie with status ${response.status}, remaining tokens: ${config.twitter.authToken?.length}`);
            await cache.set(`${lockPrefix}${auth.token}`, '1', 3600);
            // }
        } else {
            logger.debug('twitter debug: unlock twitter cookie with success');
            await cache.set(`${lockPrefix}${auth.token}`, '', 1);
        }
    }

    // X answers 404 when the cached transaction keys are no longer accepted; refetch them and retry once.
    if (response.status === 404 && clientTransactionId && !options?.refreshTransactionId) {
        logger.debug('twitter debug: 404 with x-client-transaction-id, refreshing transaction keys and retrying');
        return twitterGot(url, params, { ...options, refreshTransactionId: true });
    }

    if (response.status >= 400) {
        throw new Error(`Twitter API error: ${response.status}`);
    }

    if (auth?.token) {
        logger.debug('twitter debug: update twitter cookie');
        await cache.set(`twitter:cookie:${auth.token}`, JSON.stringify(dispatchers?.jar.serializeSync()), config.cache.contentExpire);
    }

    return responseData;
};

// A response without timeline instructions is an empty timeline (returns nothing), a rate limit (throws) or a failure to retry (returns the reason).
const getMissingInstructionsReason = (data: any, errors: any[] | undefined, path?: string[]) => {
    if ((path && !errors) || (!path && !errors && data?.user?.result?.__typename === 'UserUnavailable')) {
        return;
    }
    if (!path && JSON.stringify(data) === '{"user":{}}') {
        throw new Error('Twitter API rate limit exceeded');
    }
    const codes = errors?.map((e) => e?.code ?? e?.name).filter((value) => value !== undefined);
    return codes?.length ? `Twitter API error (${[...new Set(codes)].join(', ')})` : 'Twitter API returned no timeline instructions';
};

const hasTimelineTweets = (pinnedEntries: any[], gridEntries: any[] | undefined, moduleItems: any[] | undefined, entries: any[]) =>
    pinnedEntries.length > 0 || Boolean(gridEntries?.length) || Boolean(moduleItems?.length) || entries.some((e) => e.entryId?.startsWith('tweet-') || e.entryId?.startsWith('profile-conversation-'));

// X sometimes answers UserTweetsAndReplies without the timeline entries, or with neither tweets nor cursors for a profile that has tweets.
const isIncompleteTimeline = (instructions: any[], entries: any[], hasTweets: boolean, expectTweets: boolean) => {
    const missingAddEntries = instructions.every((i) => i.type !== 'TimelineAddEntries') && !hasTweets;
    const missingExpectedTweets = expectTweets && !hasTweets && entries.every((e) => !e.entryId?.startsWith('cursor-') && e.content?.entryType !== 'TimelineTimelineCursor');
    return missingAddEntries || missingExpectedTweets;
};

export const paginationTweets = async (endpoint: string, userId: number | undefined, variables: ApiParams, path?: string[], expectTweets = false, retried = false) => {
    const params = {
        variables: JSON.stringify({ ...variables, userId }),
        features: JSON.stringify(gqlFeatures[endpoint]),
        ...(gqlFieldToggles[endpoint] && { fieldToggles: JSON.stringify(gqlFieldToggles[endpoint]) }),
    };

    const fetchData = async () => {
        if (config.twitter.thirdPartyApi && thirdPartySupportedAPI.includes(endpoint)) {
            return await ofetch(`${config.twitter.thirdPartyApi}${gqlMap[endpoint]}`, {
                method: 'GET',
                params,
                headers: {
                    'accept-encoding': 'gzip',
                },
                publicOnly: false,
            });
        }
        return await twitterGot(baseUrl + gqlMap[endpoint], params);
    };

    const getInstructions = (data: any) => {
        if (path) {
            let instructions = data;
            for (const p of path) {
                instructions = instructions[p];
            }
            return instructions.instructions;
        }

        const userResult = data?.user?.result;
        const timeline = userResult?.timeline?.timeline || userResult?.timeline?.timeline_v2 || userResult?.timeline_v2?.timeline;
        const instructions = timeline?.instructions;
        if (!instructions) {
            logger.debug(`twitter debug: instructions not found in data: ${JSON.stringify(data)}`);
        }
        return instructions;
    };

    const retryOrThrow = async (reason: string) => {
        if (!retried) {
            logger.debug(`twitter debug: ${endpoint} incomplete (${reason}), retrying once`);
            await wait(500);
            return paginationTweets(endpoint, userId, variables, path, expectTweets, true);
        }
        throw new Error(reason);
    };

    const response = await fetchData();
    const data = response?.data;
    const errors = Array.isArray(response?.errors) && response.errors.length > 0 ? response.errors : undefined;
    const instructions = getInstructions(data);
    if (!instructions) {
        const reason = getMissingInstructionsReason(data, errors, path);
        return reason ? retryOrThrow(reason) : [];
    }

    const moduleItems = instructions.find((i) => i.type === 'TimelineAddToModule')?.moduleItems;
    const entries = instructions.find((i) => i.type === 'TimelineAddEntries')?.entries ?? [];
    const gridEntries = entries.find((i) => i.entryId === 'profile-grid-0')?.content?.items;

    const pinnedEntries = instructions.filter((instruction) => instruction.type === 'TimelinePinEntry' && instruction.entry).map((instruction) => instruction.entry);
    if (!path && endpoint === 'UserTweetsAndReplies') {
        const hasTweets = hasTimelineTweets(pinnedEntries, gridEntries, moduleItems, entries);
        if (isIncompleteTimeline(instructions, entries, hasTweets, expectTweets)) {
            return retryOrThrow('Twitter API returned an incomplete timeline response');
        }
    }

    return new Map([...pinnedEntries, ...(gridEntries || moduleItems || entries)].map((entry) => [entry.entryId, entry])).values().toArray();
};

const hydrateLegacyTweet = (legacy: any, tweet: any) => {
    const userResult = tweet.core?.user_results?.result;
    if (userResult) {
        legacy.user = {
            name: userResult.core?.name,
            screen_name: userResult.core?.screen_name,
            profile_image_url_https: userResult.avatar?.image_url,
        };
    }
    legacy.id_str = tweet.rest_id ?? legacy.id_str;
    const article = tweet.article?.article_results ? tweet.article.article_results.result : tweet.article;
    if (article && typeof article === 'object' && (article.title || article.content_state || article.plain_text || article.preview_text)) {
        legacy.article = article;
    }
    const note = tweet.note_tweet?.note_tweet_results?.result;
    if (typeof note?.text !== 'string') {
        return;
    }
    legacy.full_text = note.text;
    legacy.entities ??= {};
    for (const field of ['hashtags', 'symbols', 'urls', 'user_mentions']) {
        if (Array.isArray(note.entity_set?.[field])) {
            legacy.entities[field] = note.entity_set[field];
        }
    }
};

export function gatherLegacyFromData(entries: any[], filterNested?: string[], userId?: number | string) {
    const tweets: any[] = [];
    const contextTweets = new Map<string, any>();
    const filteredEntries: any[] = [];
    for (const entry of entries) {
        const entryId = entry.entryId;
        if (!entryId) {
            continue;
        }
        if (entryId.startsWith('tweet-') || entryId.startsWith('profile-grid-0-tweet-')) {
            filteredEntries.push(entry);
        }
        if (filterNested && filterNested.some((f) => entryId.startsWith(f))) {
            filteredEntries.push(...entry.content.items);
        }
    }
    for (const entry of filteredEntries) {
        if (!entry.entryId) {
            continue;
        }

        const content = entry.content || entry.item;
        let tweet = content?.content?.tweetResult?.result || content?.itemContent?.tweet_results?.result;
        // Handle subscriber-only preview posts (must check before tweet.tweet reassignment)
        if (tweet?.__typename === 'TweetPreviewDisplay') {
            const preview = tweet.tweet;
            if (preview?.rest_id) {
                const userResult = preview.core?.user_results?.result;
                const fakeLegacy: any = {
                    id_str: preview.rest_id,
                    full_text: `[Subscribers Only] ${preview.text ?? ''}`,
                    created_at: preview.created_at ?? '',
                    entities: { urls: [], hashtags: [], symbols: [], user_mentions: [] },
                    user_id_str: userResult?.rest_id ?? '',
                    favorite_count: preview.favorite_count ?? 0,
                    reply_count: preview.reply_count ?? 0,
                    retweet_count: preview.retweet_count ?? 0,
                };
                hydrateLegacyTweet(fakeLegacy, { core: preview.core, rest_id: preview.rest_id });
                if (userId === undefined || fakeLegacy.user_id_str === userId + '') {
                    tweets.push(fakeLegacy);
                }
            }
            continue;
        }
        if (tweet && tweet.tweet) {
            tweet = tweet.tweet;
        }
        if (!tweet) {
            continue;
        }
        const retweetResult = tweet.legacy?.retweeted_status_result?.result;
        const retweet = retweetResult?.tweet || retweetResult;
        for (const t of [tweet, retweet]) {
            if (!t?.legacy) {
                continue;
            }
            hydrateLegacyTweet(t.legacy, t);
            contextTweets.set(t.rest_id, t.legacy);
            const quote = t.quoted_status_result?.result?.tweet || t.quoted_status_result?.result;
            if (!quote?.legacy) {
                continue;
            }
            t.legacy.quoted_status = quote.legacy;
            hydrateLegacyTweet(t.legacy.quoted_status, quote);
        }
        const legacy = tweet.legacy;
        if (!legacy) {
            continue;
        }
        if (retweet) {
            legacy.retweeted_status = retweet.legacy;
        }
        if (userId === undefined || legacy.user_id_str === userId + '') {
            tweets.push(legacy);
        }
    }

    for (const tweet of contextTweets.values()) {
        const parent = contextTweets.get(tweet.in_reply_to_status_id_str);
        if (parent && parent !== tweet) {
            tweet.in_reply_to_status = parent;
        }
    }
    return tweets;
}
