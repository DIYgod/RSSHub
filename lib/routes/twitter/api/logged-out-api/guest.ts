import { config } from '@/config';
import cache from '@/utils/cache';
import logger from '@/utils/logger';
import ofetch from '@/utils/ofetch';

import { bearerToken, gqlFeatures, gqlFieldToggles } from '../web-api/constants';
import { buildGqlMap, resolveQueryIds } from '../web-api/gql-id-resolver';
import { gatherLegacyFromData } from '../web-api/utils';

/*
 * Reads posts through the GraphQL API with a guest token, as x.com's own web client does for logged-out visitors since
 * x.com stopped rendering its pages on the server for them (2026-12-18). No credentials are needed.
 *
 * A guest token allows about 50 UserTweets requests in 15 minutes, so a token that x.com refuses or that has run out is
 * replaced by a new one.
 */

const apiBaseUrl = 'https://api.x.com';
const GUEST_TOKEN_KEY = 'twitter:logged-out:guest-token';
// x.com lets a guest token live for a few hours; renew it well before that
const GUEST_TOKEN_EXPIRE = 60 * 60;

type GqlOperation = 'UserByScreenName' | 'UserOriginalsTimeline' | 'UserTweets' | 'TweetDetail';

const activateGuestToken = async () => {
    const response = await ofetch<{ guest_token?: string }>(`${apiBaseUrl}/1.1/guest/activate.json`, {
        method: 'POST',
        headers: { authorization: bearerToken },
        retry: 0,
    });
    const token = response?.guest_token;
    if (!token) {
        throw new Error('x.com gave no guest token');
    }
    await cache.set(GUEST_TOKEN_KEY, token, GUEST_TOKEN_EXPIRE);
    return token;
};

const getGuestToken = async (renew: boolean) => {
    const cached = renew ? undefined : await cache.get(GUEST_TOKEN_KEY, false);
    return cached || (await activateGuestToken());
};

const guestGql = async (operation: GqlOperation, variables: Record<string, unknown>, renew = false): Promise<any> => {
    const [token, queryIds] = await Promise.all([getGuestToken(renew), resolveQueryIds()]);
    const response = await ofetch.raw(`${apiBaseUrl}${buildGqlMap(queryIds)[operation]}`, {
        query: {
            variables: JSON.stringify(variables),
            features: JSON.stringify(gqlFeatures[operation]),
            ...(gqlFieldToggles[operation] && { fieldToggles: JSON.stringify(gqlFieldToggles[operation]) }),
        },
        headers: {
            authorization: bearerToken,
            'content-type': 'application/json',
            'x-guest-token': token,
            'x-twitter-active-user': 'yes',
            'x-twitter-client-language': 'en',
        },
        credentialHeaders: ['x-guest-token'],
        ignoreResponseError: true,
        retry: 0,
    });

    // A token that ran out or that x.com no longer accepts: forget it, so that this and later requests use a new one
    const refused = [401, 403, 429].includes(response.status);
    if (refused || response.headers.get('x-rate-limit-remaining') === '0') {
        await cache.set(GUEST_TOKEN_KEY, '', 1);
    }
    if (refused && !renew) {
        logger.debug(`twitter logged-out: guest token refused with status ${response.status} for ${operation}, using a new one`);
        return guestGql(operation, variables, true);
    }
    if (response.status >= 400) {
        throw new Error(`x.com refused the guest ${operation} request with status ${response.status}`);
    }
    const data = response._data;
    if (Array.isArray(data?.errors) && data.errors.length > 0 && !data.data) {
        throw new Error(`x.com answered the guest ${operation} request with errors: ${data.errors.map((error) => error?.code ?? error?.message).join(', ')}`);
    }
    return data?.data;
};

/** Timeline entries, pinned ones first as the web API returns them */
const getEntries = (instructions: any[] | undefined) => {
    if (!Array.isArray(instructions)) {
        return;
    }
    const pinned = instructions.filter((instruction) => instruction?.type === 'TimelinePinEntry' && instruction.entry).map((instruction) => instruction.entry);
    const entries = instructions.find((instruction) => instruction?.type === 'TimelineAddEntries')?.entries ?? [];
    return [...pinned, ...entries];
};

const getUser = async (id: string) => {
    if (id.startsWith('+')) {
        throw new Error('x.com does not let guests look up an account by its ID');
    }
    const data = await guestGql('UserByScreenName', { screen_name: id, withSafetyModeUserFields: true });
    const user = data?.user?.result;
    if (user?.__typename !== 'User' || !user.rest_id || !user.core?.screen_name) {
        throw new Error(`x.com shows guests no account ${id}`);
    }
    return {
        id_str: user.rest_id,
        name: user.core.name,
        screen_name: user.core.screen_name,
        profile_image_url: user.avatar?.image_url,
        description: user.profile_bio?.description,
    };
};

/** Posts in a user timeline response, without replies */
const readTimeline = (data: any, userId: string) => {
    const result = data?.user?.result;
    const timeline = result?.timeline?.timeline || result?.timeline?.timeline_v2 || result?.timeline_v2?.timeline;
    const entries = getEntries(timeline?.instructions);
    if (!entries) {
        throw new Error(`x.com shows guests no timeline of ${userId}; the account may be protected, suspended or unavailable`);
    }
    return gatherLegacyFromData(entries, ['profile-conversation-'], userId).filter((tweet) => !tweet.in_reply_to_status_id_str);
};

/**
 * The latest original posts of an account, without replies.
 *
 * For guests, UserTweets returns older popular posts instead of the latest ones, so read UserOriginalsTimeline, which
 * x.com's web client uses for logged-out visitors: it has the latest five or so posts and no pinned post. Fall back to
 * UserTweets when it has none.
 */
const getUserTweets = (userId: string) =>
    cache.tryGet(
        `twitter:logged-out:guest:tweets:${userId}`,
        async () => {
            const variables = {
                userId,
                count: 20,
                includePromotedContent: true,
                withQuickPromoteEligibilityTweetFields: true,
                withVoice: true,
            };
            const tweets = readTimeline(await guestGql('UserOriginalsTimeline', variables), userId);
            if (tweets.length > 0) {
                return tweets;
            }
            return readTimeline(await guestGql('UserTweets', { ...variables, withV2Timeline: true }), userId);
        },
        config.cache.routeExpire,
        false
    );

/** A post and some of its replies */
const getTweet = (status: string) =>
    cache.tryGet(
        `twitter:logged-out:guest:status:${status}`,
        async () => {
            const data = await guestGql('TweetDetail', {
                focalTweetId: status,
                includeHasBirdwatchNotes: false,
                includePromotedContent: false,
                withBirdwatchNotes: false,
                withVoice: false,
                withV2Timeline: true,
            });
            const entries = getEntries(data?.threaded_conversation_with_injections_v2?.instructions);
            if (!entries) {
                throw new Error(`x.com shows guests no post ${status}`);
            }
            return gatherLegacyFromData(entries, ['homeConversation-', 'conversationthread-']);
        },
        config.cache.routeExpire,
        false
    );

export default {
    getUser,
    getUserTweets,
    getTweet,
};
