type DebugInfo = {
    hitCache: number;
    request: number;
    etag: number;
    error: number;
    paths: Record<string, number>;
    routes: Record<string, number>;
    errorPaths: Record<string, number>;
    errorRoutes: Record<string, number>;
};

const debug: DebugInfo = {
    hitCache: 0,
    request: 0,
    etag: 0,
    error: 0,
    routes: {},
    paths: {},
    errorRoutes: {},
    errorPaths: {},
};

const maxPaths = 1000;
const maxPathLength = 512;

/**
 * Counts a request for the debug page, which shows the paths with the most requests. Long paths are left out, and when there are
 * too many, the half with the fewest requests makes room for new ones.
 */
export const countPath = (counts: Record<string, number>, path: string) => {
    if (path.length > maxPathLength) {
        return;
    }
    if (!Object.hasOwn(counts, path)) {
        const paths = Object.keys(counts);
        if (paths.length >= maxPaths) {
            const rarest = paths.toSorted((a, b) => counts[a] - counts[b]).slice(0, maxPaths / 2);
            for (const rare of rarest) {
                delete counts[rare];
            }
        }
        counts[path] = 0;
    }
    counts[path]++;
};

export const getDebugInfo = () => debug;
export const setDebugInfo = (info: typeof debug) => Object.assign(debug, info);
