import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { TsdownPlugin } from 'tsdown';
import { defineConfig } from 'tsdown';

// Plugin to automatically resolve .worker.ts files instead of .ts files
function workerAliasPlugin(): TsdownPlugin {
    return {
        name: 'worker-alias',
        resolveId(source, importer) {
            // Skip if no importer (entry point) or already a .worker file
            if (!importer || source.includes('.worker')) {
                return null;
            }

            // Handle relative imports
            if (source.startsWith('.')) {
                const importerDir = path.dirname(importer);
                const resolved = path.resolve(importerDir, source);

                // Try .worker.ts and .worker.tsx variants
                for (const ext of ['.worker.ts', '.worker.tsx']) {
                    const workerPath = resolved + ext;
                    if (fs.existsSync(workerPath)) {
                        return workerPath;
                    }
                    // Also check if source already has extension
                    const withoutExt = resolved.replace(/\.(ts|tsx)$/, '');
                    const workerPathAlt = withoutExt + ext;
                    if (fs.existsSync(workerPathAlt)) {
                        return workerPathAlt;
                    }
                }
            }

            // Handle @/ alias imports
            if (source.startsWith('@/')) {
                const relativePath = source.slice(2); // Remove @/
                const libPath = path.resolve('./lib', relativePath);

                // Try .worker.ts and .worker.tsx variants
                for (const ext of ['.worker.ts', '.worker.tsx']) {
                    const workerPath = libPath + ext;
                    if (fs.existsSync(workerPath)) {
                        return workerPath;
                    }
                    // Handle directory imports (e.g., @/utils/cache -> @/utils/cache/index.worker.ts)
                    const indexWorkerPath = path.join(libPath, 'index') + ext;
                    if (fs.existsSync(indexWorkerPath)) {
                        return indexWorkerPath;
                    }
                }
            }

            return null;
        },
    };
}

const cifrante = createRequire(path.resolve('node_modules/teleproto/package.json')).resolve('cifrante');
const oxcParserWasm = createRequire(createRequire(path.resolve('package.json')).resolve('oxc-parser/package.json')).resolve('@oxc-parser/binding-wasm32-wasip1/wasm.wasm');

// Wrangler uploads dist-worker as it is, one module per chunk (`no_bundle` in the Wrangler configs).
// Bundling every chunk again into one script made the Worker compile all routes at startup, which
// went over the startup CPU limit. So every import in the output must resolve to a file in
// dist-worker: these WebAssembly imports are copied there (see `copy`) and imported by relative path.
const vendorModules: Array<{ matches: (source: string) => boolean; id: string }> = [
    { matches: (source) => source === 'xxhash-wasm', id: './vendor/xxhash-wasm/xxhash-wasm.js' },
    { matches: (source) => source === '@oxc-parser/binding-wasm32-wasip1/wasm.wasm', id: `./vendor/${path.basename(oxcParserWasm)}` },
    { matches: (source) => source.endsWith('/simplecc_wasm_bg.wasm'), id: './vendor/simplecc_wasm_bg.wasm' },
];

function vendorModulesPlugin(): TsdownPlugin {
    return {
        name: 'worker-vendor-modules',
        resolveId(source) {
            const vendorModule = vendorModules.find(({ matches }) => matches(source));
            return vendorModule ? { id: vendorModule.id, external: true } : null;
        },
    };
}

// header-generator requires these packages while it runs and reads its data files next to itself.
// In the Worker the packages are only there when bundled, and the files are in /bundle (see `copy`).
const headerGeneratorReplacements: Record<string, Array<[from: string, to: string]>> = {
    'header-generator.js': [
        ["require(fileURLToPath(import.meta.resolve('zod')))", 'zodModule'],
        ["require('@apify/validations')", 'validationsModule'],
        ['import.meta.dirname', "'/bundle'"],
    ],
    'utils.js': [["require('browserslist')", 'browserslist']],
};
const headerGeneratorImports: Record<string, string> = {
    'header-generator.js': "import * as zodModule from 'zod'; import * as validationsModule from '@apify/validations';",
    'utils.js': "import browserslist from 'browserslist';",
};

function headerGeneratorPlugin(): TsdownPlugin {
    return {
        name: 'worker-header-generator',
        transform(code, id) {
            const file = id.match(/\/node_modules\/header-generator\/([\w-]+\.js)$/)?.[1];
            const replacements = file && headerGeneratorReplacements[file];
            if (!replacements) {
                return null;
            }
            let result = code;
            for (const [from, to] of replacements) {
                if (!result.includes(from)) {
                    throw new Error(`header-generator/${file} no longer contains ${from}, update tsdown-worker.config.ts`);
                }
                result = result.replaceAll(from, () => to);
            }
            return `${headerGeneratorImports[file]}\n${result}`;
        },
    };
}

export default defineConfig({
    entry: ['./lib/worker.ts'],
    outDir: 'dist-worker',
    format: 'esm',
    dts: false,
    minify: true,
    clean: true,
    platform: 'node',
    target: 'esnext',
    treeshake: true,
    copy: [
        { from: 'node_modules/header-generator/data_files', to: 'dist-worker' },
        // xxhash-wasm's workerd export, which imports its WebAssembly from the same directory
        { from: ['node_modules/xxhash-wasm/workerd/xxhash-wasm.js', 'node_modules/xxhash-wasm/workerd/xxhash.wasm'], to: 'dist-worker/vendor/xxhash-wasm' },
        { from: [oxcParserWasm, 'node_modules/simplecc-wasm/pkg/web/simplecc_wasm_bg.wasm'], to: 'dist-worker/vendor' },
    ],
    define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        'process.env.VERCEL_ENV': JSON.stringify(''),
        'import.meta.dirname': JSON.stringify('/worker'),
        // CommonJS compatibility
        __dirname: JSON.stringify('/bundle'),
        __filename: JSON.stringify('/worker/index.mjs'),
    },
    plugins: [vendorModulesPlugin(), workerAliasPlugin(), headerGeneratorPlugin()],
    alias: {
        // External dependencies that need Worker-compatible replacements
        'dotenv/config': path.resolve('./lib/shims/dotenv-config.ts'),
        '@sentry/node': path.resolve('./lib/shims/sentry-node.ts'),
        '@honeybadger-io/js': path.resolve('./lib/shims/honeybadger.ts'),
        typescript: path.resolve('./lib/shims/typescript.ts'),
        jsdom: path.resolve('./lib/shims/jsdom.ts'),
        'pac-proxy-agent': path.resolve('./lib/shims/pac-proxy-agent.ts'),
        'simplecc-wasm': path.resolve('./lib/shims/simplecc-wasm.ts'),
        cifrante: path.join(path.dirname(cifrante), 'cifrante.mjs'),
    },
    deps: {
        onlyBundle: false,
        neverBundle: [
            // Exclude non-code files that might be accidentally imported
            /\/_README$/,
            /\.node$/,
        ],
        alwaysBundle: [/.*/],
    },
});
