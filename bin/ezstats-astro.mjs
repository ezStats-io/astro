#!/usr/bin/env node

import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage = 'Usage: ezstats-astro init-fixture <new-directory>';

async function createFixture(directory) {
    const project = resolve(directory);
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const files = [
        'astro.config.mjs',
        'claimable-state.mjs',
        'verify.mjs',
        'src/lib/claim-proof.mjs',
        'src/lib/quote.js',
        'src/pages/quote.astro',
        'src/pages/release.json.js',
        'src/pages/robots.txt.js',
    ];

    await mkdir(project);
    try {
        for (const file of files) {
            const destination = join(project, file);
            await mkdir(dirname(destination), { recursive: true });
            await copyFile(join(root, 'fixture', file), destination);
        }

        const manifest = {
            name: 'ezstats-claimable-astro-fixture',
            private: true,
            type: 'module',
            scripts: {
                build: 'astro build',
                serve: 'node dist/server/entry.mjs',
                verify: 'node verify.mjs',
            },
            dependencies: {
                '@astrojs/node': pkg.devDependencies['@astrojs/node'],
                '@ezstats/astro': pkg.version,
                astro: pkg.devDependencies.astro,
                playwright: pkg.devDependencies.playwright,
            },
        };
        await writeFile(join(project, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
        await writeFile(join(project, '.gitignore'), 'node_modules/\ndist/\n.astro/\n.env*\n');
    } catch (error) {
        await rm(project, { recursive: true, force: true });
        throw error;
    }

    console.log(JSON.stringify({ status: 'created', directory: project, next: 'Install the project dependencies and build the fixture.' }));
}

const args = process.argv.slice(2);
if (!args.length || args[0] === '--help' || args[0] === '-h') {
    console.log(usage);
} else if (args.length !== 2 || args[0] !== 'init-fixture' || args[1].startsWith('-')) {
    console.error(usage);
    process.exitCode = 1;
} else {
    try {
        await createFixture(args[1]);
    } catch (error) {
        console.error(error.code === 'EEXIST' ? 'Choose a directory that does not exist.' : 'Unable to create the Astro fixture.');
        process.exitCode = 1;
    }
}
