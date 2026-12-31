import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('../bin/ezstats-astro.mjs', import.meta.url));

test('the Astro command exports a standalone registry fixture and preserves an existing project', async t => {
    const scratch = await mkdtemp(join(tmpdir(), 'ezstats-astro-scaffold-'));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const project = join(scratch, 'fixture');
    const scaffold = () => spawnSync(process.execPath, [command, 'init-fixture', project], { encoding: 'utf8' });

    const first = scaffold();
    assert.equal(first.status, 0, first.stderr);
    const manifest = await readFile(join(project, 'package.json'), 'utf8');
    const pkg = JSON.parse(manifest);
    assert.match(pkg.dependencies['@ezstats/astro'], /^\d+\.\d+\.\d+$/);
    assert.equal(pkg.scripts.verify, 'node verify.mjs');
    assert.match(await readFile(join(project, 'astro.config.mjs'), 'utf8'), /from '@ezstats\/astro'/);
    assert.match(await readFile(join(project, 'src/pages/quote.astro'), 'utf8'), /from '@ezstats\/astro\/diagnostic'/);

    assert.equal(scaffold().status, 1);
    assert.equal(await readFile(join(project, 'package.json'), 'utf8'), manifest);
});
