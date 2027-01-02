// Bun prefers the `bun` condition of package exports. minify-docker.js keeps only the files that Node.js loads, so the files behind
// that condition are missing in the image. Without the condition Bun loads the same files as Node.js.
//   node scripts/docker/drop-bun-exports.mjs <directory with node_modules>
/* eslint-disable no-console */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const withoutBun = (value) => {
    if (Array.isArray(value)) {
        return value.map((child) => withoutBun(child));
    }
    if (typeof value !== 'object' || value === null) {
        return value;
    }
    return Object.fromEntries(
        Object.entries(value)
            .filter(([condition]) => condition !== 'bun')
            .map(([condition, child]) => [condition, withoutBun(child)])
    );
};

const root = process.argv[2] ?? '.';
const files = fs.globSync('node_modules/.pnpm/*/node_modules/{*,@*/*}/package.json', { cwd: root });
for (const file of files) {
    const manifestPath = path.join(root, file);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const changed = { ...manifest, exports: withoutBun(manifest.exports), imports: withoutBun(manifest.imports) };
    if (JSON.stringify(changed) === JSON.stringify(manifest)) {
        continue;
    }
    fs.writeFileSync(manifestPath, JSON.stringify(changed, null, 2));
    console.log(`Bun loads the Node.js files of ${manifest.name}@${manifest.version}`);
}
