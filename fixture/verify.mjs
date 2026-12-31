import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { readClaimableState } from './claimable-state.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quotePath = '/quote/';

function exactHttpsOrigin(value, name) {
    const url = URL.parse(value ?? '');
    if (url?.protocol !== 'https:' || url.origin !== value) throw new Error(`${name} must be an exact HTTPS origin.`);
    return url.origin;
}

export async function verifyDeployedFixture(env = process.env) {
    const claimable = readClaimableState(env, { runner: true });
    const origin = exactHttpsOrigin(claimable?.origin ?? env.EZSTATS_FIXTURE_ORIGIN, 'EZSTATS_FIXTURE_ORIGIN');
    const collector = exactHttpsOrigin(claimable?.collector ?? env.EZSTATS_COLLECTOR_ORIGIN, 'EZSTATS_COLLECTOR_ORIGIN');
    const site = claimable?.site_id ?? env.EZSTATS_SITE_ID;
    const key = claimable?.setup_token ?? env.EZSTATS_API_KEY;
    const { EZSTATS_GOAL_ID: goal, EZSTATS_RELEASE: release } = env;
    if (!release || !/^[A-Za-z0-9._-]{1,128}$/.test(release)) throw new Error('Set EZSTATS_RELEASE to the deployed release.');
    if (!claimable && (!key || !uuid.test(site) || !uuid.test(goal))) {
        throw new Error('Set EZSTATS_API_KEY, EZSTATS_SITE_ID and EZSTATS_GOAL_ID.');
    }
    const pins = env.EZSTATS_CHROMIUM_CERT_SPKI;
    if (pins && !pins.split(',').every(pin => /^[A-Za-z0-9+/]{43}=$/.test(pin))) {
        throw new Error('EZSTATS_CHROMIUM_CERT_SPKI must contain base64-encoded SHA-256 certificate public-key pins.');
    }
    const claimEndpoint = `${collector}/api/v1/astro/claimable-sites/${site}`;
    const endpoint = claimable ? `${claimEndpoint}/runs` : `${collector}/api/v1/sites/${site}/astro-diagnostics`;
    const quoteUrl = origin + quotePath;

    async function json(url, options) {
        const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`Diagnostic HTTP request returned ${response.status}.`);
        return response.json();
    }

    const args = pins ? [`--ignore-certificate-errors-spki-list=${pins}`] : [];
    if (env.EZSTATS_CHROMIUM_RESOLVER_RULES) args.push(`--host-resolver-rules=${env.EZSTATS_CHROMIUM_RESOLVER_RULES}`);
    const browser = await chromium.launch({
        args,
        executablePath: env.EZSTATS_FIXTURE_CHROMIUM,
    });
    try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        context.setDefaultTimeout(10000);
        const page = await context.newPage();
        const markerUrl = `${origin}/release.json`;
        let events;
        let unexpectedRequest = false;
        await context.route('**/*', route => {
            const request = route.request();
            const url = new URL(request.url());
            if ((url.origin === origin && request.method() === 'GET')
                || ((url.href === quoteUrl || url.href === events) && request.method() === 'POST')) return route.continue();
            unexpectedRequest = true;
            return route.abort();
        });
        const markerResponse = await page.goto(markerUrl);
        assert(markerResponse?.ok() && page.url() === markerUrl, 'deployed release marker loaded directly');
        const marker = await markerResponse.json();
        assert.equal(marker?.release === release, true, 'deployed release marker matches');

        const auth = { Accept: 'application/json', Authorization: `Bearer ${key}` };
        const writeHeaders = { ...auth, 'Content-Type': 'application/json' };
        if (claimable) {
            const verified = await json(`${claimEndpoint}/verify-origin`, {
                method: 'POST', headers: writeHeaders, body: '{}',
            });
            assert.ok(verified.success && verified.verified === true, 'collector verified fixture origin');
        }
        const run = await json(endpoint, {
            method: 'POST',
            headers: writeHeaders,
            body: JSON.stringify(claimable ? { release } : { origin, release, page_path: quotePath, quote_path: quotePath, goal_id: goal }),
        });
        if (!run?.success || !uuid.test(run.run_id) || !/^[0-9a-f]{64}$/.test(run.run_token)) {
            throw new Error('The collector did not issue a diagnostic run.');
        }
        const runRoute = claimable ? 'astro/claimable-runs' : 'astro-diagnostics';
        events = `${collector}/api/v1/${runRoute}/${run.run_id}/events`;
        const readReceipt = () => json(`${endpoint}/${run.run_id}`, { headers: auth });
        await context.addInitScript(binding => {
            if (location.origin !== binding.origin || location.pathname !== binding.path || window.top !== window) return;
            Object.defineProperty(window, 'ezStatsAstroDiagnostic', {
                value: Object.freeze({ id: binding.id, token: binding.token }),
            });
        }, { origin, path: quotePath, id: run.run_id, token: run.run_token });
        const first = await page.goto(quoteUrl);
        assert(first?.ok() && page.url() === quoteUrl, 'controlled quote page loaded');
        assert.equal(await page.locator('meta[name="ezstats-release"]').getAttribute('content') === release, true, 'rendered deployment release matches');
        assert.equal((await readReceipt()).checks.pageview.observed, 0, 'consent starts denied');
        await page.getByRole('button', { name: 'Enable analytics for this fixture' }).click();
        assert.equal(await page.evaluate(() => window.ezStatsAstroConsent === true), true, 'fixture recorded explicit analytics consent');
        const [hit] = await Promise.all([page.waitForResponse(events), page.reload()]);
        assert(hit.ok(), 'diagnostic pageview reached the collector');
        await page.getByText('Diagnostic pageview recorded', { exact: true }).waitFor();
        const observedPageview = { evidence_id: await page.locator('#pageview-result').getAttribute('data-evidence-id') };
        assert(uuid.test(observedPageview.evidence_id), 'collector returned a pageview evidence ID');

        const select = page.getByLabel('Test case');
        const submit = page.getByRole('button', { name: 'Submit test quote' });
        const output = page.locator('#quote-result');
        async function sendQuote(scenario) {
            await select.selectOption(scenario);
            const [reply] = await Promise.all([
                page.waitForResponse(response => response.url() === quoteUrl && response.request().method() === 'POST'),
                submit.click(),
            ]);
            return reply;
        }
        async function quoteEvidence() {
            await page.getByText('Quote accepted', { exact: true }).waitFor();
            return {
                evidence_id: await output.getAttribute('data-evidence-id'),
                submission_id: await output.getAttribute('data-submission-id'),
            };
        }
        const invalid = await sendQuote('invalid');
        assert.equal(invalid.status(), 422, 'the application rejected an invalid quote');
        await page.getByText('Quote rejected', { exact: true }).waitFor();
        assert.equal((await readReceipt()).checks.quote.observed, 0, 'invalid quote produced no evidence');
        const accepted = await sendQuote('accepted');
        assert.equal(accepted.status(), 200, 'the application accepted a fixture quote');
        const observedQuote = await quoteEvidence();
        assert(uuid.test(observedQuote.evidence_id) && uuid.test(observedQuote.submission_id),
            'the application returned accepted quote evidence');
        const retry = await sendQuote('accepted');
        assert.equal(retry.status(), 200, 'retry of the accepted submission is idempotent');
        assert.deepEqual(await quoteEvidence(), observedQuote, 'retry preserved the same accepted quote receipt');

        const receipt = await readReceipt();
        assert.equal(receipt?.status, 'passed');
        assert.equal(receipt.origin, origin);
        assert.equal(receipt.release, release);
        assert.equal(receipt.run_id, run.run_id);
        assert.equal(receipt.site_id, site);
        if (!claimable) assert.equal(receipt.checks.quote.goal_id, goal);
        for (const [check, evidence] of [['pageview', observedPageview], ['quote', observedQuote]]) {
            assert.equal(receipt.checks[check].verdict, 'pass');
            assert.equal(receipt.checks[check].observed, 1);
            assert.deepEqual(receipt.checks[check].evidence_ids, [evidence.evidence_id]);
        }
        assert.equal(unexpectedRequest, false, 'fixture used only approved origins and diagnostic endpoints');
        return { release_marker_verified: true, controlled_quote: 'accepted', receipt };
    } finally {
        await browser.close();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        console.log(JSON.stringify(await verifyDeployedFixture(), null, 2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
