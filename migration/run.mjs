import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const routeFields = ['source_path', 'target_path', 'behavior', 'expected_status', 'indexable'];
const permanent = [301, 308];

function checkedPath(path) {
    return typeof path === 'string' && path.length <= 499 && /^\/[A-Za-z0-9._~/-]*$/.test(path)
        && !path.includes('//') && !path.split('/').some(part => part === '.' || part === '..');
}

export function validateRouteMap(input) {
    if (!Array.isArray(input) || input.length === 0 || input.length > 16) {
        throw new Error('Provide one to 16 migration route entries.');
    }
    const seen = new Set();
    let quotes = 0;
    for (const entry of input) {
        if (!entry || typeof entry !== 'object' || Object.keys(entry).length !== routeFields.length
            || !routeFields.every(field => Object.hasOwn(entry, field)) || !checkedPath(entry.source_path)
            || seen.has(entry.source_path) || typeof entry.indexable !== 'boolean') {
            throw new Error('Each migration entry needs a unique, fixed source path and an explicit indexability expectation.');
        }
        seen.add(entry.source_path);
        switch (entry.behavior) {
            case 'redirect':
                if (!checkedPath(entry.target_path) || entry.target_path === entry.source_path || !permanent.includes(entry.expected_status)) {
                    throw new Error('A redirect needs a distinct fixed target and an expected 301 or 308 status.');
                }
                break;
            case 'quote':
                quotes++;
                if (entry.target_path !== '/quote/' || entry.expected_status !== 200) {
                    throw new Error('The controlled quote target must be /quote/ with a 200 response.');
                }
                break;
            case 'retire':
                if (entry.target_path !== null || ![404, 410].includes(entry.expected_status) || entry.indexable) {
                    throw new Error('A retired route needs a 404 or 410 status and no indexable target.');
                }
                break;
            default:
                throw new Error('Unsupported migration route behavior.');
        }
    }
    if (quotes !== 1) throw new Error('Provide exactly one controlled quote route.');
    if (input.some(entry => seen.has(entry.target_path))) {
        throw new Error('Map each source directly to a final destination outside the legacy source set.');
    }
    return input;
}

function exactOrigin(value, name) {
    const origin = URL.parse(value ?? '');
    if (origin?.protocol !== 'https:' || origin.origin !== value) throw new Error(`Set ${name} to an exact HTTPS origin.`);
    return origin.origin;
}

function routeLocation(location, origin, source) {
    if (!location) return null;
    const url = URL.parse(location, origin + source);
    if (!url || url.origin !== origin || url.username || url.password || url.search || url.hash) return null;
    return url.pathname;
}

export async function verifyMappedRoutes(routes, observations, origin, read) {
    const sources = new Map(observations.map(observation => [observation.path, observation]));
    const rereads = new Map();
    function probe(path) {
        if (!rereads.has(path)) rereads.set(path, read(path));
        return rereads.get(path);
    }
    const results = [];
    for (const route of routes) {
        const before = sources.get(route.source_path);
        if (!before) throw new Error('The baseline is missing an observation for a mapped source.');
        const source = await probe(route.source_path);
        const hasRedirect = route.target_path !== null && route.source_path !== route.target_path;
        const validSourceStatus = route.behavior === 'quote' && hasRedirect
            ? permanent.includes(source.status)
            : source.status === route.expected_status;
        const location = routeLocation(source.location, origin, route.source_path);
        const issues = [];
        if (!validSourceStatus) issues.push('source_status');
        if (hasRedirect && location !== route.target_path) issues.push('redirect_location');
        if (!hasRedirect && source.location !== null) issues.push('unexpected_location');

        let target = null;
        if (route.target_path !== null && issues.length === 0) {
            target = hasRedirect ? await probe(route.target_path) : source;
            if (target.status !== 200) issues.push('target_status');
            if (target.markup?.canonical_path !== route.target_path) issues.push('canonical');
            if (target.markup?.indexable !== route.indexable) issues.push('indexability');
            if (route.behavior === 'quote' && target.markup?.has_quote_form !== true) issues.push('quote_form');
            if (before.has_google_analytics && target.markup?.has_google_analytics !== true) issues.push('google_analytics_missing');
        }
        results.push({
            source_path: route.source_path,
            target_path: route.target_path,
            behavior: route.behavior,
            expected_status: route.expected_status,
            observed_status: source.status,
            observed_redirect_path: location,
            final_status: target?.status ?? null,
            canonical_path: target?.markup?.canonical_path ?? null,
            indexable: target?.markup?.indexable ?? (route.behavior === 'retire' && issues.length === 0 ? false : null),
            verdict: issues.length === 0 ? 'pass' : 'fail',
            issues,
        });
    }
    return results;
}

async function captureObservations(routes, read) {
    const observations = [];
    for (const route of routes) {
        const snapshot = await read(route.source_path);
        if (snapshot.status !== 200 || !snapshot.markup) {
            throw new Error(`The WordPress source ${route.source_path} did not return directly observable HTML.`);
        }
        if (route.behavior === 'quote' && !snapshot.markup.has_quote_form) {
            throw new Error('The mapped WordPress quote page did not contain a form.');
        }
        observations.push({ path: route.source_path, status: snapshot.status, final_path: route.source_path, ...snapshot.markup });
    }
    if (!observations.some(observation => observation.has_wordpress)) {
        throw new Error('None of the supplied source routes show a WordPress marker.');
    }
    return observations;
}

export async function runMigration(command, env = process.env) {
    if (!['capture', 'verify'].includes(command)) throw new Error('Usage: node migration/run.mjs capture|verify');
    const origin = exactOrigin(env.EZSTATS_FIXTURE_ORIGIN, 'EZSTATS_FIXTURE_ORIGIN');
    const collector = exactOrigin(env.EZSTATS_COLLECTOR_ORIGIN, 'EZSTATS_COLLECTOR_ORIGIN');
    const { EZSTATS_API_KEY: key, EZSTATS_SITE_ID: site, EZSTATS_GOAL_ID: goal } = env;
    if (!key || !uuid.test(site) || !uuid.test(goal)) throw new Error('Set EZSTATS_API_KEY, EZSTATS_SITE_ID and EZSTATS_GOAL_ID.');
    const collection = `/sites/${site}/astro-migrations/baselines`;

    async function api(path, payload) {
        const headers = { Accept: 'application/json', Authorization: `Bearer ${key}` };
        if (payload) headers['Content-Type'] = 'application/json';
        const response = await fetch(`${collector}/api/v1${path}`, {
            method: payload ? 'POST' : 'GET',
            headers,
            body: payload ? JSON.stringify(payload) : undefined,
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error(`Migration API returned HTTP ${response.status}.`);
        const result = await response.json();
        if (result?.success !== true) throw new Error('The migration API did not confirm the operation.');
        return result;
    }

    const { openMigrationProbe } = await import('./browser-probe.mjs');
    let baseline;
    let routes;
    if (command === 'capture') {
        const map = env.EZSTATS_MIGRATION_MAP;
        const info = map && await stat(map);
        if (!info?.isFile() || info.size > 32 * 1024) throw new Error('Set EZSTATS_MIGRATION_MAP to a bounded JSON route map file.');
        routes = validateRouteMap(JSON.parse(await readFile(map, 'utf8')));
        const query = new URLSearchParams({ intent: 'migrate', site_id: site, site_url: origin });
        const plan = await api('/astro/setup?' + query);
        if (plan.site_id !== site || plan.decision !== 'reuse') throw new Error('The setup plan did not confirm reuse of the requested WordPress property.');
    } else {
        const baselineId = env.EZSTATS_MIGRATION_BASELINE_ID;
        if (!uuid.test(baselineId)) throw new Error('Set EZSTATS_MIGRATION_BASELINE_ID to the saved WordPress baseline UUID.');
        baseline = await api(`${collection}/${baselineId}`);
        const continuity = baseline.continuity;
        if (baseline.baseline_id !== baselineId || baseline.site_id !== site || baseline.goal_id !== goal
            || URL.parse(baseline.site_url)?.href !== origin + '/'
            || continuity?.verdict !== 'pass' || continuity.site_id !== site || continuity.goal_id !== goal) {
            throw new Error('The baseline origin, property or active goal no longer matches the authorized migration.');
        }
        routes = validateRouteMap(baseline.routes);
    }

    const probe = await openMigrationProbe(origin, env);
    let results;
    try {
        if (command === 'capture') {
            const observations = await captureObservations(routes, probe.read);
            baseline = await api(collection, { site_url: origin, goal_id: goal, routes, observations, observed_at: new Date().toISOString() });
            if (!uuid.test(baseline.baseline_id) || baseline.site_id !== site || baseline.goal_id !== goal) {
                throw new Error('The baseline did not confirm the requested property and goal.');
            }
            return baseline;
        }
        results = await verifyMappedRoutes(routes, baseline.observations, origin, probe.read);
    } finally {
        await probe.close();
    }

    const receipt = { baseline_id: baseline.baseline_id, continuity: baseline.continuity, routes: results };
    if (results.some(result => result.verdict === 'fail')) return { status: 'failed', ...receipt };

    const { verifyDeployedFixture } = await import('../fixture/verify.mjs');
    try {
        const diagnostic = await verifyDeployedFixture(env);
        return { status: 'passed', ...receipt, diagnostic };
    } catch {
        return { status: 'failed', ...receipt,
            diagnostic: { status: 'failed', message: 'The controlled quote diagnostic did not issue a passing receipt.' } };
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await runMigration(process.argv[2]);
        console.log(JSON.stringify(result, null, 2));
        if (result.status === 'failed') process.exitCode = 1;
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
