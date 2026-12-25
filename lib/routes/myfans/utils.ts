import InvalidParameterError from '@/errors/types/invalid-parameter';
import cache from '@/utils/cache';
import ofetch from '@/utils/ofetch';

import type { Post, UserProfile } from './types';

const apiBaseUrl = 'https://api.myfans.jp';
export const baseUrl = 'https://myfans.jp';

const headers = {
    'accept-language': 'ja',
    'google-ga-data': 'event328',
};

export const showByUsername = (username: string) =>
    cache.tryGet(`myfans:account:${username}`, async () => {
        const accountInfo = await ofetch<UserProfile>(`${apiBaseUrl}/api/v2/users/show_by_username`, {
            headers,
            query: {
                username,
            },
        });

        if (!accountInfo.id) {
            throw new InvalidParameterError('This creator does not exist.');
        }

        return accountInfo;
    });

export const getPostByAccountId = async (accountId) => {
    const post = await ofetch<{ data: Post[] }>(`${apiBaseUrl}/api/v2/users/${accountId}/posts`, {
        headers,
        query: {
            sort_key: 'publish_start_at',
            page: 1,
        },
    });

    return post.data;
};
