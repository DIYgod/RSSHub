import { defineConfig } from 'tsdown';

import { bundledForBun } from './tsdown.config.ts';

export default defineConfig({
    entry: {
        pkg: './lib/pkg.ts',
        // the magpie plugin (package.json's exports["./server"]) and the RSSHub server it runs
        magpie: './lib/magpie/plugin.ts',
        'magpie-server': './lib/magpie/server.ts',
    },
    shims: true,
    clean: true,
    dts: true,
    copy: ['lib/assets', { from: 'lib/magpie/page/*', to: 'dist-lib/magpie' }],
    outDir: 'dist-lib',
    deps: {
        onlyBundle: false,
        // magpie runs its plugins, and the server of this one, on Bun
        alwaysBundle: bundledForBun,
    },
});
