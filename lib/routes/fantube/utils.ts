import { config } from '@/config';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';

import type { CreatorFragment, PostReelNode } from './types';

export const baseUrl = 'https://www.fantube.tokyo';

export const getCreatorFragment = (username: string) =>
    cache.tryGet(`fantube:creator-profile:${username}`, async (): Promise<Pick<CreatorFragment, 'displayName' | 'description' | 'avatarImageUrl'>> => {
        const response = await ofetch<{ data?: { posts: { nodes: Array<{ creator: Pick<CreatorFragment, 'displayName' | 'description' | 'avatarImageUrl'> }> } } }>('https://api.prd.fantube.tokyo/graphql', {
            method: 'POST',
            headers: { Referer: baseUrl },
            body: {
                query: /* GraphQL */ `
                    query CreatorProfile($identifier: String!) {
                        posts(where: { status: { equals: PUBLISHED }, creator: { is: { identifier: { equals: $identifier } } } }, first: 1) {
                            nodes {
                                creator {
                                    displayName
                                    description
                                    avatarImageUrl
                                }
                            }
                        }
                    }
                `,
                variables: { identifier: username },
            },
        });
        const creatorFragment = response.data?.posts.nodes[0]?.creator;
        if (!creatorFragment) {
            throw new Error(`FANTUBE did not return public creator metadata for ${username}.`);
        }

        return creatorFragment;
    });

export const getCreatorPostReelList = (identifier: string, limit: number): Promise<PostReelNode[]> =>
    cache.tryGet(
        `fantube:creatorPostReelList:v2:${identifier}:${limit}`,
        async () => {
            const response = await ofetch<{ data: { posts: { nodes: PostReelNode[] } } }>('https://api.prd.fantube.tokyo/graphql', {
                headers: {
                    Referer: baseUrl,
                },
                body: JSON.stringify({
                    query: /* GraphQL */ `
                        query CreatorPostReelList($identifier: String!, $first: Int, $after: String, $last: Int, $before: String) {
                            posts(
                                where: { status: { equals: PUBLISHED }, creator: { is: { identifier: { equals: $identifier } } } }
                                orderBy: [{ pinnedAt: { nulls: last, sort: desc } }, { order: asc }, { createdAt: desc }, { id: desc }]
                                first: $first
                                after: $after
                                last: $last
                                before: $before
                            ) {
                                nodes {
                                    ...PostSwiper_Post
                                }
                                pageInfo {
                                    hasNextPage
                                    endCursor
                                    hasPreviousPage
                                    startCursor
                                }
                            }
                        }

                        fragment PostSwiper_Post on Post {
                            id
                            title
                            isFavorite
                            favoritesCount
                            ...PostSwiperSlide_Post
                        }

                        fragment PostSwiperSlide_Post on Post {
                            id
                            type
                            title
                            price
                            creator {
                                displayName
                            }
                            ...PostVideoElement_Post
                            ...PostImageElement_Post
                        }

                        fragment PostVideoElement_Post on Post {
                            id
                            title
                            contentData {
                                ... on PostVideoType {
                                    __typename
                                    videoUrl
                                    isSample
                                    noSample
                                    durationSeconds
                                }
                            }
                            isFavorite
                            sampleVideoId
                            thumbnailUrl
                            creator {
                                displayName
                            }
                            ...PostInfo_Post
                            ...VideoControlIcons_Post
                            ...PurchaseWrapper_Post
                        }

                        fragment PostInfo_Post on Post {
                            title
                            description
                            publishStartAt
                            price
                            isBuyEnabled
                            ...Profile_Post
                        }

                        fragment Profile_Post on Post {
                            id
                            creator {
                                id
                                isSelf
                                identifier
                                displayName
                                avatarImageUrl
                                following
                            }
                        }

                        fragment VideoControlIcons_Post on Post {
                            id
                            isMine
                            pinnedAt
                            favoritesCount
                            ...PostComment_Post
                        }

                        fragment PostComment_Post on Post {
                            id
                            isMine
                            canComment
                            comments(where: { OR: [{ parentPostComment: { is: { isDeleted: { equals: false } } } }, { parentPostCommentId: { equals: null } }], isDeleted: { equals: false } }) {
                                totalCount
                            }
                            ...PostCommentReplyDrawer_Post
                        }

                        fragment PostCommentReplyDrawer_Post on Post {
                            id
                            isMine
                            canComment
                        }

                        fragment PurchaseWrapper_Post on Post {
                            id
                            title
                            price
                            creator {
                                displayName
                            }
                            ...PostPurchaseDialog_Post
                            ...PostPurchaseSingleDialog_Post
                        }

                        fragment PostPurchaseDialog_Post on Post {
                            id
                            isBuyEnabled
                            price
                            thumbnailUrl
                            title
                            planPosts(orderBy: [{ plan: { deleteRequestAt: { sort: desc, nulls: first } } }, { plan: { isRecommended: desc } }, { plan: { price: asc } }]) {
                                nodes {
                                    plan {
                                        id
                                        title
                                        price
                                        ...PlanSwiper_Plan
                                    }
                                }
                            }
                            creator {
                                displayName
                            }
                            ...PostPurchaseSingleDialog_Post
                        }

                        fragment PlanSwiper_Plan on Plan {
                            id
                            ...PlanSwiperItem_Plan
                        }

                        fragment PlanSwiperItem_Plan on Plan {
                            id
                            title
                            price
                            isArchive
                            isRecommended
                            deleteRequestAt
                            isSubscribing
                            subscriptionCloseAt
                            capacity
                            subscribersCount
                            planPosts(where: { post: { is: { status: { equals: PUBLISHED } } } }, first: 7, orderBy: [{ createdAt: desc }]) {
                                nodes {
                                    post {
                                        id
                                        thumbnailUrl
                                        title
                                    }
                                }
                                totalCount
                            }
                            ...PlanUnavailableNote_Plan
                        }

                        fragment PlanUnavailableNote_Plan on Plan {
                            capacity
                            subscribersCount
                            subscriptionCloseAt
                            deleteRequestAt
                        }

                        fragment PostPurchaseSingleDialog_Post on Post {
                            id
                            price
                            thumbnailUrl
                            title
                            isBuyEnabled
                        }

                        fragment PostImageElement_Post on Post {
                            id
                            title
                            contentData {
                                __typename
                                ... on PostImageType {
                                    encrypted
                                    imageUrls
                                    count
                                }
                            }
                            isFavorite
                            creator {
                                displayName
                            }
                            ...PostInfo_Post
                            ...ImageControlIcons_Post
                            ...PurchaseWrapper_Post
                        }

                        fragment ImageControlIcons_Post on Post {
                            id
                            isMine
                            pinnedAt
                            favoritesCount
                            ...PostComment_Post
                        }
                    `,
                    variables: { identifier, first: limit, after: '' },
                    operationName: 'CreatorPostReelList',
                }),
                method: 'POST',
            });

            return response.data.posts.nodes;
        },
        config.cache.routeExpire,
        false
    );
