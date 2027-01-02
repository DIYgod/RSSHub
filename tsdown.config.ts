import { defineConfig } from 'tsdown';

// Bun answers the bare name `undici` with a stand-in that ignores `connect.lookup` and `ProxyAgent` without an error, which
// turns off the check of private addresses and PROXY_URI. Only the bundled package works on both runtimes.
// http-cookie-agent extends classes of undici, so it has to use the same copy.
export const bundledForBun = [/^undici(?:\/|$)/, /^http-cookie-agent(?:\/|$)/];

const namespaceOf = (id: string) => /[\\/]lib[\\/]routes[\\/]([^\\/]+)[\\/]/.exec(id)?.[1];

export default defineConfig({
    entry: ['./lib/index.ts'],
    minify: true,
    shims: true,
    clean: true,
    copy: ['lib/assets'],
    deps: {
        onlyBundle: false,
        alwaysBundle: bundledForBun,
    },
    outputOptions: {
        chunkFileNames(chunk) {
            let namespace = chunk.facadeModuleId ? namespaceOf(chunk.facadeModuleId) : undefined;
            if (!namespace) {
                const namespaces = new Set(chunk.moduleIds.map((id) => namespaceOf(id)));
                if (namespaces.size === 1) {
                    namespace = [...namespaces][0];
                }
            }
            return namespace && namespace !== chunk.name ? `${namespace}-[name]-[hash].mjs` : '[name]-[hash].mjs';
        },
    },
});
