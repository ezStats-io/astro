import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { validateRouteMap, verifyMappedRoutes } from '../migration/run.mjs';

const origin = 'https://migration.example';
const map = JSON.parse(await readFile(new URL('../migration/example-map.json', import.meta.url), 'utf8'));
const observations = map.map(route => ({ path: route.source_path, has_google_analytics: route.behavior !== 'retire' }));

function evidence(overrides = {}) {
    const routes = {
        '/services/web-design/': { status: 308, location: '/web-design/' },
        '/web-design/': { status: 200, location: null, markup: { canonical_path: '/web-design/', indexable: true, has_google_analytics: true } },
        '/request-quote/': { status: 308, location: origin + '/quote/' },
        '/quote/': { status: 200, location: null, markup: { canonical_path: '/quote/', indexable: true, has_quote_form: true, has_google_analytics: true } },
        '/thank-you/': { status: 410, location: null },
        ...overrides,
    };
    const reads = [];
    return { reads, async read(path) {
        reads.push(path);
        assert(Object.hasOwn(routes, path), 'probe only reads declared source and target paths');
        return routes[path];
    } };
}

test('the WordPress fixture map requires bounded fixed paths and one controlled quote target', () => {
    assert.equal(validateRouteMap(map), map);
    for (const target_path of ['//outside.example/', '/%2e%2e/web-design/', '/web-design/?x=1', '/web-design/#fragment']) {
        assert.throws(() => validateRouteMap([{ ...map[0], target_path }, ...map.slice(1)]), /fixed target/);
    }
    assert.throws(() => validateRouteMap([map[0], map[0], map[1]]), /unique/);
    assert.throws(() => validateRouteMap([{ ...map[0], unexpected: 'field' }, ...map.slice(1)]), /unique/);
    assert.throws(() => validateRouteMap([map[0], map[2]]), /exactly one/);
    assert.throws(() => validateRouteMap([{ ...map[1], target_path: '/other-form/' }]), /controlled quote target/);
    assert.throws(() => validateRouteMap([{ ...map[0], target_path: map[1].source_path }, map[1]]), /final destination/);
});

test('permanent redirects, self-canonical targets, indexability and retirement produce separate results', async () => {
    const fixture = evidence();
    const checks = await verifyMappedRoutes(validateRouteMap(map), observations, origin, fixture.read);
    assert.deepEqual(checks.map(check => check.verdict), ['pass', 'pass', 'pass']);
    assert.deepEqual(fixture.reads, ['/services/web-design/', '/web-design/', '/request-quote/', '/quote/', '/thank-you/']);
    assert.equal(checks[0].observed_redirect_path, '/web-design/');
    assert.equal(checks[1].canonical_path, '/quote/');
    assert.equal(checks[2].indexable, false);
});

test('an external or temporary redirect is recorded without probing its destination', async () => {
    const fixture = evidence({
        '/services/web-design/': { status: 308, location: 'https://outside.example/web-design/' },
        '/request-quote/': { status: 302, location: '/quote/' },
    });
    const checks = await verifyMappedRoutes(map, observations, origin, fixture.read);
    assert.deepEqual(fixture.reads, ['/services/web-design/', '/request-quote/', '/thank-you/']);
    assert.deepEqual(checks.map(check => check.issues), [['redirect_location'], ['source_status'], []]);
});

test('a canonically wrong, non-indexable target or an unretired thank-you route fails even when the page loads', async () => {
    const fixture = evidence({
        '/quote/': { status: 200, location: null, markup: { canonical_path: '/', indexable: false } },
        '/thank-you/': { status: 200, location: null },
    });
    const checks = await verifyMappedRoutes(map, observations, origin, fixture.read);
    assert.deepEqual(checks[1].issues, ['canonical', 'indexability', 'quote_form', 'google_analytics_missing']);
    assert.deepEqual(checks[2].issues, ['source_status']);
});
