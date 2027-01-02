import { auth as googleAuth, youtube as googleYoutube } from '@googleapis/youtube';

import { config } from '@/config';
import { isWorker } from '@/utils/is-worker';
import logger from '@/utils/logger';

const { OAuth2 } = googleAuth;
const workerFetch: typeof fetch = (input, init) => fetch(input, init);
const transportOptions = isWorker ? { fetchImplementation: workerFetch } : {};

// numbered by their position in YOUTUBE_KEY, so that the log can name a key without showing it
const clients = (config.youtube?.key?.split(',') ?? []).map((key, index) => ({ key, number: index + 1, api: googleYoutube({ version: 'v3', auth: key, ...transportOptions }), restsUntil: 0 })).filter(({ key }) => key);

// Reasons Google attaches to a 403 when the project is out of quota. gaxios keeps the
// raw error body under response.data; googleapis-common also copies `errors` onto the error.
const quotaErrorReasons = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded']);
const isQuotaError = (error) => {
    const errors = error?.response?.data?.error?.errors ?? error?.errors;
    return Array.isArray(errors) && errors.some((e) => quotaErrorReasons.has(e?.reason));
};

// Reasons of google.api.ErrorReason that refuse the key itself, whatever is asked with it
const keyErrorReasons = new Set(['API_KEY_INVALID', 'API_KEY_SERVICE_BLOCKED', 'API_KEY_HTTP_REFERRER_BLOCKED', 'API_KEY_IP_ADDRESS_BLOCKED', 'CONSUMER_INVALID', 'CONSUMER_SUSPENDED', 'SERVICE_DISABLED']);
const getKeyErrorReason = (error): string | undefined => {
    const details = error?.response?.data?.error?.details;
    return Array.isArray(details) ? details.find((detail) => keyErrorReasons.has(detail?.reason))?.reason : undefined;
};
const KEY_REST_HOURS = 6;

let turn = 0;
const exec = async (func) => {
    const usable = clients.filter(({ restsUntil }) => restsUntil <= performance.now());
    const start = turn++ % (usable.length || 1);
    let lastError;
    for (const client of [...usable.slice(start), ...usable.slice(0, start)]) {
        try {
            // Only the data, as callers cache the result as JSON. The response itself also has the API key in its `config`,
            // and on Bun a `body` which gaxios has read already and which throws when it is turned into JSON.
            // eslint-disable-next-line no-await-in-loop
            const { data } = await func(client.api);
            return { data };
        } catch (error: any) {
            const keyErrorReason = getKeyErrorReason(error);
            if (keyErrorReason) {
                // requests at the same time can find the same key
                if (client.restsUntil <= performance.now()) {
                    client.restsUntil = performance.now() + KEY_REST_HOURS * 60 * 60 * 1000;
                    logger.warn(`YouTube API key number ${client.number} is refused (${keyErrorReason}) and left out for ${KEY_REST_HOURS} hours`);
                }
                continue;
            }
            lastError = error;
            // What is not there is not there for the other keys either, and each of them would pay for the answer
            if (error?.response?.status === 404) {
                return;
            }
        }
    }
    // Every key failed. When that is because the quota is gone, returning undefined only
    // moves the failure to the caller's `.data` access ("Cannot read properties of
    // undefined"), which hides the actual cause. Surface it instead. Other failures keep
    // returning undefined so callers that treat it as "not found" behave as before, but are
    // logged, as the routes quietly fall back to a source with fewer videos.
    if (!lastError) {
        return;
    }
    if (isQuotaError(lastError)) {
        throw lastError;
    }
    // the message of a failed connection has the URL with the API key
    logger.warn(`YouTube API request failed: ${String(lastError.message).replaceAll(/([?&]key=)[^&\s]+/g, '$1***')}`);
};

let youtubeOAuth2Client;
if (config.youtube && config.youtube.clientId && config.youtube.clientSecret && config.youtube.refreshToken) {
    youtubeOAuth2Client = new OAuth2({
        clientId: config.youtube.clientId,
        clientSecret: config.youtube.clientSecret,
        redirectUri: 'https://developers.google.com/oauthplayground',
        transporterOptions: transportOptions,
    });
    youtubeOAuth2Client.setCredentials({ refresh_token: config.youtube.refreshToken });
}

export { exec, youtubeOAuth2Client };
