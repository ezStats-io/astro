import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { acceptQuote } from '../fixture/src/lib/quote.js';

const settings = {
    origin: 'https://fixture.example',
    collector: 'https://collector.example',
    release: 'abc',
    goalId: randomUUID(),
    secret: 'test-only-fixture-secret',
};
const example = {
    run_id: randomUUID(),
    run_token: 'a'.repeat(64),
    scenario: 'accepted',
    submission_id: randomUUID(),
};

function request(body, origin = settings.origin) {
    return new Request(`${settings.origin}/quote/`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

test('invalid, cross-origin or personal data submissions never reach the collector', async () => {
    const send = () => assert.fail('collector must not be contacted');
    assert.equal((await acceptQuote(request(example, 'https://other.example'), settings, send)).status, 403);
    assert.equal((await acceptQuote(request({ ...example, scenario: 'invalid' }), settings, send)).status, 422);
    assert.equal((await acceptQuote(request({ ...example, email: 'hidden@example.test' }), settings, send)).status, 422);
    assert.equal((await acceptQuote(request({ ...example, scenario: 'a'.repeat(1100) }), settings, send)).status, 422);
    assert.equal((await acceptQuote(request(example), { ...settings, secret: undefined }, send)).status, 503);
});

test('fixture forwards an accepted submission with the server-bound goal and returns only matching evidence', async () => {
    const evidence = randomUUID();
    const payload = { success: true, accepted: true, submission_id: example.submission_id, evidence_id: evidence };
    const send = async (url, options) => {
        assert.equal(url, `${settings.collector}/api/v1/astro-diagnostics/${example.run_id}/quote`);
        assert.equal(options.headers['X-Ezstats-Fixture-Secret'], settings.secret);
        assert.equal(options.redirect, 'error');
        assert.deepEqual(JSON.parse(options.body), {
            run_token: example.run_token,
            submission_id: example.submission_id,
            release: settings.release,
            page_url: settings.origin + '/quote/',
            goal_id: settings.goalId,
        });
        return Response.json(payload);
    };
    for (let attempt = 0; attempt < 2; attempt++) {
        const result = await acceptQuote(request(example), settings, send);
        assert.equal(result.status, 200);
        assert.deepEqual(await result.json(), { accepted: true, submission_id: example.submission_id, evidence_id: evidence });
    }
    const wrong = await acceptQuote(request(example), settings, async () => Response.json({ ...payload, submission_id: randomUUID() }));
    assert.equal(wrong.status, 502);
});

test('a claimable quote forwards only a synthetic result with its server credential', async () => {
    const evidence = randomUUID();
    const result = await acceptQuote(request(example), { ...settings, claimable: true, goalId: undefined }, async (url, options) => {
        assert.equal(url, `${settings.collector}/api/v1/astro/claimable-runs/${example.run_id}/quote`);
        assert.equal(options.headers['X-Ezstats-Fixture-Secret'], settings.secret);
        assert.equal(options.headers.Origin, undefined);
        assert.deepEqual(JSON.parse(options.body), {
            run_token: example.run_token,
            submission_id: example.submission_id,
            release: settings.release,
            page_url: settings.origin + '/quote/',
        });
        return Response.json({ success: true, accepted: true, submission_id: example.submission_id, evidence_id: evidence });
    });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { accepted: true, submission_id: example.submission_id, evidence_id: evidence });
});
