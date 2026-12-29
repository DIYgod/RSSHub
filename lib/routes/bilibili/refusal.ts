import { FetchError } from 'ofetch';

import { isWorker } from '@/utils/is-worker';
import wait from '@/utils/wait';

// Bilibili answers some endpoints by chance: from a server in a data center about four requests in ten pass, whatever headers
// and cookie they have, and the same request often passes a few seconds later. Workers have a browser that sends refused requests
// again (see playwright-fetch.ts), so they ask once.
const maxAttempts = isWorker ? 1 : 4;
const minPause = 5000;
const maxPause = 9000;

// Risk control, a refused request, and two for too many requests
const refusedCodes = new Set([-352, -412, -509, -799]);

/** An answer that says that the request was refused, without the HTTP status 412 */
export class RefusedError extends Error {}

/** Throws when an answer has an error code. `task` is what the request was for, as in "fetching the desktop feed". */
export const assertAnswered = ({ code, message }: { code?: number; message?: string }, task: string) => {
    if (!code) {
        return;
    }
    const text = `Got error code ${code} while ${task}: ${message}`;
    throw refusedCodes.has(code) ? new RefusedError(text) : new Error(text);
};

const isRefusal = (error: unknown) => error instanceof RefusedError || (error instanceof FetchError && error.response?.status === 412);

/** Asks again after a refusal. The pauses differ, so that feeds that were asked for together do not all come back together. */
export async function retryRefusals<T>(ask: () => Promise<T>, attempt = 1): Promise<T> {
    try {
        return await ask();
    } catch (error) {
        if (!isRefusal(error) || attempt >= maxAttempts) {
            throw error;
        }
    }
    await wait(minPause + Math.random() * (maxPause - minPause));
    return retryRefusals(ask, attempt + 1);
}
