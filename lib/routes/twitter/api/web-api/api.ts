import { config } from '@/config';
import InvalidParameterError from '@/errors/types/invalid-parameter';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';

import { getTwitterUserCacheKey, TWITTER_USER_CACHE_EXPIRE } from '../../utils';
import { baseUrl, gqlFeatures, gqlMap, initGqlMap } from './constants';
import type { ApiParams } from './utils';
import { gatherLegacyFromData, paginationTweets, twitterGot } from './utils';

const isRestId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

const getUserResult = (response: any) => {
    const errors = response?.errors;
    if (errors !== undefined && errors !== null && (!Array.isArray(errors) || errors.length > 0)) {
        const codes = Array.isArray(errors) ? [...new Set(errors.map((error) => error?.code))] : [];
        throw new Error(`Twitter API user lookup failed${codes.length ? ` (codes: ${codes.join(', ')})` : ''}`);
    }

    // Some third-party providers return errors with HTTP 200 outside GraphQL.
    const code = response?.code;
    if (code >= 400) {
        if (code === 404 && response.message === 'User not found') {
            throw new InvalidParameterError('Twitter API could not find this user');
        }
        throw new Error(`Twitter API user lookup failed (code: ${code})`);
    }

    const user = response?.data?.user;
    if (user === null || user?.result === null) {
        throw new InvalidParameterError("This account doesn't exist");
    }
    const result = user?.result;
    if (result?.__typename === 'UserUnavailable') {
        throw new InvalidParameterError('Twitter user is unavailable');
    }
    if (!result || !isRestId(result.rest_id)) {
        throw new Error('Twitter API returned an incomplete user response');
    }
    return result;
};

const getUserData = async (id: string) => {
    // Other Twitter API adapters cache different schemas under the legacy key.
    const data = await cache.tryGet(
        `twitter:web:userdata:v2:${id}`,
        async () => {
            const params = {
                variables: id.startsWith('+')
                    ? JSON.stringify({
                          userId: id.slice(1),
                          withSafetyModeUserFields: true,
                      })
                    : JSON.stringify({
                          screen_name: id,
                          withSafetyModeUserFields: true,
                      }),
                features: JSON.stringify(id.startsWith('+') ? gqlFeatures.UserByRestId : gqlFeatures.UserByScreenName),
                fieldToggles: JSON.stringify({
                    withAuxiliaryUserLabels: false,
                }),
            };

            const response = config.twitter.thirdPartyApi
                ? await ofetch(`${config.twitter.thirdPartyApi}${id.startsWith('+') ? gqlMap.UserByRestId : gqlMap.UserByScreenName}`, {
                      method: 'GET',
                      params,
                      headers: {
                          'accept-encoding': 'gzip',
                      },
                      publicOnly: false,
                  })
                : await twitterGot(`${baseUrl}${id.startsWith('+') ? gqlMap.UserByRestId : gqlMap.UserByScreenName}`, params, {
                      allowNoAuth: !id.startsWith('+'),
                  });

            // HTTP 200 can still contain GraphQL errors; never cache those responses.
            getUserResult(response);
            return response;
        },
        TWITTER_USER_CACHE_EXPIRE
    );
    return getUserResult(data);
};

const cacheTryGet = async (_id, params, operationName, func) => {
    const user = await getUserData(_id);
    return cache.tryGet(getTwitterUserCacheKey(user.rest_id, operationName, params), () => func(user.rest_id, params, user), config.cache.routeExpire, false);
};

const getUserTweets = (id: string, params?: ApiParams) =>
    cacheTryGet(id, params, 'getUserTweets', async (id, params: ApiParams = {}) => {
        const tweets = gatherLegacyFromData(
            await paginationTweets('UserTweets', id, {
                ...params,
                count: params.count ?? 20,
                includePromotedContent: true,
                withQuickPromoteEligibilityTweetFields: true,
                withVoice: true,
                withV2Timeline: true,
            }),
            ['profile-conversation-'],
            id
        );
        // Keep only root posts; drop replies and self-thread continuations from profile-conversation modules
        return tweets.filter((t) => !t.in_reply_to_status_id_str);
    });

const getUserTweetsAndReplies = (id: string, params?: ApiParams) =>
    cacheTryGet(id, params, 'getUserTweetsAndReplies', async (id, params: ApiParams = {}, user?: any) =>
        gatherLegacyFromData(
            await paginationTweets(
                'UserTweetsAndReplies',
                id,
                {
                    ...params,
                    count: params.count ?? 20,
                    includePromotedContent: true,
                    withCommunity: true,
                    withVoice: true,
                    withV2Timeline: true,
                },
                undefined,
                !user?.privacy?.protected && (user?.tweet_counts?.tweets ?? user?.legacy?.statuses_count ?? 0) > 0
            ),
            ['profile-conversation-'],
            id
        )
    );

const getUserMedia = (id: string, params?: ApiParams) =>
    cacheTryGet(id, params, 'getUserMedia', async (id, params = {}) =>
        gatherLegacyFromData(
            await paginationTweets('UserMedia', id, {
                ...params,
                count: 20,
                includePromotedContent: false,
                withClientEventToken: false,
                withBirdwatchNotes: false,
                withVoice: true,
                withV2Timeline: true,
            })
        )
    );

const getUserLikes = (id: string, params?: ApiParams) =>
    cacheTryGet(id, params, 'getUserLikes', async (id, params = {}) =>
        gatherLegacyFromData(
            await paginationTweets('Likes', id, {
                ...params,
                includeHasBirdwatchNotes: false,
                includePromotedContent: false,
                withBirdwatchNotes: false,
                withVoice: false,
                withV2Timeline: true,
            })
        )
    );

const getUserTweet = (id: string, params?: ApiParams) =>
    cacheTryGet(id, params, 'getUserTweet', async (id, params = {}) =>
        gatherLegacyFromData(
            await paginationTweets(
                'TweetDetail',
                id,
                {
                    ...params,
                    includeHasBirdwatchNotes: false,
                    includePromotedContent: false,
                    withBirdwatchNotes: false,
                    withVoice: false,
                    withV2Timeline: true,
                },
                ['threaded_conversation_with_injections_v2']
            ),
            ['homeConversation-', 'conversationthread-']
        )
    );

const getSearch = async (keywords: string, params?: ApiParams) =>
    gatherLegacyFromData(
        await paginationTweets(
            'SearchTimeline',
            undefined,
            {
                ...params,
                rawQuery: keywords,
                count: 20,
                querySource: 'typed_query',
                product: 'Latest',
            },
            ['search_by_raw_query', 'search_timeline', 'timeline']
        )
    );

const getList = async (id: string, params?: ApiParams) =>
    gatherLegacyFromData(
        await paginationTweets(
            'ListLatestTweetsTimeline',
            undefined,
            {
                ...params,
                listId: id,
                count: 20,
            },
            ['list', 'tweets_timeline', 'timeline']
        ),
        ['listConversation-']
    );

const getUser = async (id: string) => {
    const user = await getUserData(id);
    return {
        profile_image_url: user.avatar?.image_url,
        description: user.profile_bio?.description,
        ...user.core,
    };
};

const getHomeTimeline = async (id: string, params?: ApiParams) =>
    gatherLegacyFromData(
        await paginationTweets(
            'HomeTimeline',
            undefined,
            {
                ...params,
                count: 20,
                includePromotedContent: true,
                latestControlAvailable: true,
                requestContext: 'launch',
                withCommunity: true,
            },
            ['home', 'home_timeline_urt']
        )
    );

const getHomeLatestTimeline = async (id: string, params?: ApiParams) =>
    gatherLegacyFromData(
        await paginationTweets(
            'HomeLatestTimeline',
            undefined,
            {
                ...params,
                count: 20,
                includePromotedContent: true,
                latestControlAvailable: true,
                requestContext: 'launch',
                withCommunity: true,
            },
            ['home', 'home_timeline_urt']
        )
    );

export default {
    getUser,
    getUserTweets,
    getUserTweetsAndReplies,
    getUserMedia,
    getUserLikes,
    getUserTweet,
    getSearch,
    getList,
    getHomeTimeline,
    getHomeLatestTimeline,
    init: initGqlMap,
};
