import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const astro = dirname(require.resolve('astro/package.json'));
const root = await mkdtemp(join(tmpdir(), 'ezstats-astro-'));
const production = 'https://site.example';
const preview = 'https://preview.example';
const collector = 'https://go.ezstats.io/events';
const fixtureToken = 'T'.repeat(32);

try {
    await createFixture();
    build(false);
    await checkBrowser();
    build(true);
    const assets = join(root, 'dist/client/_astro');
    const module = (await readdir(assets)).find(name => name.startsWith('page.'));
    assert(module, 'SSR build includes the standalone browser module');
    const bytes = gzipSync(await readFile(join(assets, module))).length;
    assert(bytes <= 2048, `Expected adapter within 2 KB gzip, received ${bytes} bytes`);
    console.log(`Static Chromium fixture and Node SSR build passed (${bytes} bytes gzip).`);
} finally {
    await rm(root, { recursive: true, force: true });
}

async function createFixture() {
    await mkdir(join(root, 'node_modules/@ezstats'), { recursive: true });
    await mkdir(join(root, 'node_modules/@astrojs'), { recursive: true });
    await mkdir(join(root, 'src/pages'), { recursive: true });
    await symlink(astro, join(root, 'node_modules/astro'));
    await symlink(dirname(require.resolve('@astrojs/node/package.json')), join(root, 'node_modules/@astrojs/node'));
    await symlink(fileURLToPath(new URL('../', import.meta.url)), join(root, 'node_modules/@ezstats/astro'));
    await writeFile(join(root, 'astro.config.mjs'), `
        import { defineConfig } from 'astro/config';
        import node from '@astrojs/node';
        import ezstats from '@ezstats/astro';
        const ssr = process.env.EZSTATS_FIXTURE_SSR === '1';
        export default defineConfig({
            site: '${production}', base: '/test', prefetch: true,
            ...(ssr ? { output: 'server', adapter: node({ mode: 'standalone' }) } : {}),
            integrations: [ezstats({ trackingToken: '${fixtureToken}', paths: ['/test/', '/test/quote/'] })],
        });
    `);
    const page = `---
import { ClientRouter } from 'astro:transitions';
---
<html>
    <head><title>Astro pilot fixture</title><ClientRouter /></head>
    <body>
        <a id="home" href="/test/">Home</a>
        <a id="quote" href="/test/quote/" data-astro-prefetch="hover">Quote</a>
        <a id="hash" href="#details">Details</a>
        <p id="details">Details</p>
    </body>
</html>`;
    await writeFile(join(root, 'src/pages/index.astro'), page);
    await writeFile(join(root, 'src/pages/quote.astro'), page);
}

function build(ssr) {
    execFileSync(process.execPath, [join(astro, 'bin/astro.mjs'), 'build'], {
        cwd: root,
        env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1', EZSTATS_FIXTURE_SSR: ssr ? '1' : '0' },
        stdio: 'inherit',
    });
}

async function checkBrowser() {
    const browser = await chromium.launch({ executablePath: process.env.EZSTATS_FIXTURE_CHROMIUM });
    const hits = [];
    try {
        const context = await browser.newContext();
        await context.addInitScript(() => {
            window.ezStatsAstroConsent = !location.search.includes('deny=1');
        });
        await context.route('**/*', async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.href === collector) {
                hits.push({ headers: await request.allHeaders(), payload: request.postDataJSON() });
                await route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': production } });
                return;
            }
            if (![production, preview].includes(url.origin) || !url.pathname.startsWith('/test/')) {
                await route.abort();
                return;
            }
            const path = url.pathname.slice('/test/'.length);
            const asset = path.startsWith('_astro/');
            const file = asset ? path : path + 'index.html';
            await route.fulfill({
                body: await readFile(join(root, 'dist', file)),
                contentType: asset ? 'application/javascript' : 'text/html',
            });
        });

        const page = await context.newPage();
        const pendingHit = () => page.waitForResponse(collector);
        const settle = () => page.waitForTimeout(150);
        await page.goto(`${production}/test/?deny=1`);
        await settle();
        assert.equal(hits.length, 0, 'initial consent denied');
        await Promise.all([pendingHit(), page.goto(`${production}/test/?email=redact#redact`)]);
        await page.hover('#quote');
        await settle();
        assert.equal(hits.length, 1, 'prefetch adds no pageview');
        await page.click('#hash');
        await settle();
        assert.equal(hits.length, 1, 'hash-only navigation adds no pageview');
        await Promise.all([pendingHit(), page.click('#quote')]);
        await Promise.all([pendingHit(), page.click('#home')]);
        await Promise.all([pendingHit(), page.reload()]);
        assert.deepEqual(hits.map(row => row.payload.url), [
            `${production}/test/`, `${production}/test/quote/`, `${production}/test/`, `${production}/test/`,
        ]);
        assert.deepEqual(hits.map(row => row.payload.page_sequence), [1, 2, 3, 4]);
        assert.equal(new Set(hits.map(row => row.payload.event_id)).size, 4);
        assert.equal(new Set(hits.map(row => row.payload.sessionId)).size, 1);
        assert(hits.every(({ headers }) => headers.referer === undefined && headers.cookie === undefined));
        await Promise.all([pendingHit(), page.evaluate(() => history.back())]);
        assert.equal(hits.at(-1).payload.url, `${production}/test/quote/`);

        const consent = granted => page.evaluate(value => {
            window.ezStatsAstroConsent = value;
            document.dispatchEvent(new Event('ezstats:astro-consent'));
        }, granted);
        await consent(false);
        await page.click('#home');
        await settle();
        assert.equal(hits.length, 5, 'withdrawal stops collection');
        await consent(true);
        await settle();
        assert.equal(hits.length, 5, 'grant does not replay collection');
        await Promise.all([pendingHit(), page.click('#quote')]);
        assert.equal(hits.at(-1).payload.page_sequence, 1, 'grant starts a new session');
        await page.goto(`${preview}/test/`);
        await settle();
        assert.equal(hits.length, 6, 'preview host adds no pageview');
    } finally {
        await browser.close();
    }
}
