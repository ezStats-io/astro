import assert from 'node:assert/strict';
import { test } from 'node:test';
import ezstats from '../src/integration.js';

const trackingToken = 'ez_' + 'T'.repeat(32);
const config = { site: 'https://site.example', base: '/docs/' };

function build(integration, command = 'build', astroConfig = config) {
    const scripts = [];
    integration.hooks['astro:config:setup']({
        command,
        config: astroConfig,
        injectScript: (...args) => scripts.push(args),
    });
    return scripts;
}

test('an unconfigured registration adds no browser code', () => {
    assert.deepEqual(ezstats(), { name: '@ezstats/astro', hooks: {} });
    assert.throws(() => ezstats({}), /public tracking token/);
});

test('production build injects one bundled module for the approved origin and base paths', () => {
    const integration = ezstats({ trackingToken, paths: ['/docs', '/docs/', '/docs/quote/'] });
    const [[stage, source]] = build(integration);
    const options = JSON.parse(source.match(/install\((.*)\);/)[1]);
    assert.equal(stage, 'page');
    assert.deepEqual(options, {
        origin: 'https://site.example',
        collectorOrigin: 'https://go.ezstats.io',
        trackingToken,
        paths: ['/docs', '/docs/quote'],
    });
    assert.deepEqual(build(integration, 'dev'), []);
});

test('invalid public identifiers, origins and path scopes fail before injecting', () => {
    assert.throws(() => ezstats({ trackingToken: 'site-uuid', paths: ['/'] }), /public tracking token/);
    for (const paths of [[], ['/docs/a?secret=1'], ['/docs/%61'], ['/docs/../admin'], ['/docs//quote']]) {
        assert.throws(() => ezstats({ trackingToken, paths }), /fixed public paths/);
    }
    assert.throws(() => ezstats({ trackingToken, paths: ['/'], collectorOrigin: 'https://collector.example/api' }), /only the origin/);
    assert.throws(() => build(ezstats({ trackingToken, paths: ['/docs-other'] })), /include Astro config.base/);
    assert.throws(() => build(ezstats({ trackingToken, paths: ['/docs'] }), 'build', {
        site: 'https://site.example/staging', base: '/docs',
    }), /pathname in config.site/);
});

test('a diagnostic build selects the isolated module and preserves exact approved paths', () => {
    const options = {
        trackingToken,
        collectorOrigin: 'https://staging.example',
        paths: ['/docs/quote/'],
        diagnostic: { release: 'fixture-build.42' },
    };
    const [[stage, source]] = build(ezstats(options));
    assert.equal(stage, 'page');
    assert.match(source, /@ezstats\/astro\/diagnostic/);
    assert.doesNotMatch(source, /@ezstats\/astro\/browser/);
    const injected = JSON.parse(source.match(/installDiagnostic\((.*)\);/)[1]);
    assert.deepEqual(injected, {
        trackingToken,
        collectorOrigin: options.collectorOrigin,
        paths: options.paths,
        origin: 'https://site.example',
        release: options.diagnostic.release,
    });
    assert.throws(() => ezstats({ ...options, collectorOrigin: undefined }), /explicit collectorOrigin/);
    assert.throws(() => ezstats({ ...options, diagnostic: { release: 'unsafe release' } }), /release/);
});

test('a claimable deployment builds an isolated probe without a public tracking token', () => {
    const [[stage, source]] = build(ezstats({
        collectorOrigin: 'https://staging.example',
        paths: ['/docs/quote/'],
        diagnostic: { release: 'claimable-build', claimable: true },
    }));
    assert.equal(stage, 'page');
    assert.match(source, /@ezstats\/astro\/diagnostic/);
    assert.doesNotMatch(source, /@ezstats\/astro\/browser/);
    const injected = JSON.parse(source.match(/installDiagnostic\((.*)\);/)[1]);
    assert.deepEqual(injected, {
        collectorOrigin: 'https://staging.example',
        paths: ['/docs/quote/'],
        origin: 'https://site.example',
        release: 'claimable-build',
        claimable: true,
    });
});
