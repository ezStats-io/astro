import { chromium } from 'playwright';

const probePath = '/.well-known/ezstats-migration-probe';
const maxBytes = 512 * 1024;
const timeout = 8000;

export async function openMigrationProbe(origin, env = process.env) {
    const pins = env.EZSTATS_CHROMIUM_CERT_SPKI;
    if (pins && !pins.split(',').every(pin => /^[A-Za-z0-9+/]{43}=$/.test(pin))) {
        throw new Error('EZSTATS_CHROMIUM_CERT_SPKI must contain base64-encoded SHA-256 public-key pins.');
    }
    const args = pins ? [`--ignore-certificate-errors-spki-list=${pins}`] : [];
    if (env.EZSTATS_CHROMIUM_RESOLVER_RULES) args.push(`--host-resolver-rules=${env.EZSTATS_CHROMIUM_RESOLVER_RULES}`);
    const browser = await chromium.launch({ args, executablePath: env.EZSTATS_FIXTURE_CHROMIUM });
    try {
        const context = await browser.newContext({ serviceWorkers: 'block' });
        const page = await context.newPage();
        const network = await context.newCDPSession(page);
        await network.send('Network.enable');
        const probeUrl = origin + probePath;
        let activeUrl;
        await context.route('**/*', route => {
            const request = route.request();
            if (request.url() === probeUrl && request.isNavigationRequest()) {
                return route.fulfill({ body: '<!doctype html><title>ezStats migration probe</title>', contentType: 'text/html' });
            }
            if (request.url() === activeUrl && request.method() === 'GET' && request.resourceType() === 'fetch') {
                return route.continue();
            }
            return route.abort();
        });
        await page.goto(probeUrl, { timeout });
        return {
            async read(path) {
                // Fetch passes through Chromium for scoped DNS and certificate settings.
                // The probe never navigates to site content or follows a server redirect.
                const url = new URL(path, origin);
                if (url.origin !== origin || url.pathname !== path || url.search || url.hash || url.href === probeUrl) {
                    throw new Error('The migration probe only reads exact same-origin paths.');
                }
                activeUrl = url.href;
                try {
                    const [response, parsed] = await Promise.all([
                        observeResponse(network, url.href),
                        page.evaluate(readMarkup, { url: url.href, maxBytes, timeout }),
                    ]);
                    return {
                        status: response.status,
                        location: Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'location')?.[1] ?? null,
                        markup: parsed,
                    };
                } catch {
                    throw new Error(`The migration probe could not read ${path} within its limits.`);
                } finally {
                    activeUrl = undefined;
                }
            },
            close: () => browser.close(),
        };
    } catch (error) {
        await browser.close();
        throw error;
    }
}

function observeResponse(network, url) {
    return new Promise((resolve, reject) => {
        const onResponse = ({ response }) => finish(response);
        const onRedirect = ({ redirectResponse }) => finish(redirectResponse);
        const timer = setTimeout(() => {
            cleanup();
            reject(new Error('The browser did not observe a response.'));
        }, timeout);
        function cleanup() {
            clearTimeout(timer);
            network.off('Network.responseReceived', onResponse);
            network.off('Network.requestWillBeSent', onRedirect);
        }
        function finish(response) {
            if (response?.url !== url) return;
            cleanup();
            resolve(response);
        }
        // Chromium reports a manual fetch redirect through redirectResponse,
        // before any destination request. The fetch still gets an opaque result.
        network.on('Network.responseReceived', onResponse);
        network.on('Network.requestWillBeSent', onRedirect);
    });
}

async function readMarkup({ url, maxBytes, timeout }) {
    const response = await fetch(url, {
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'manual',
        mode: 'same-origin',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(timeout),
    });
    if (response.type === 'opaqueredirect' || !response.ok
        || !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let bytes = 0;
    let body = '';
    for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > maxBytes) {
            await reader.cancel();
            throw new Error('The HTML exceeded the probe limit.');
        }
        body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();

    // Detached markup provides only observations. Site scripts are never executed.
    const markup = new DOMParser().parseFromString(body, 'text/html');
    const canonicals = [...markup.querySelectorAll('link[rel~="canonical"]')];
    let canonical_path = null;
    if (canonicals.length === 1) {
        const href = canonicals[0].getAttribute('href');
        if (href) {
            try {
                const canonical = new URL(href, url);
                if (canonical.origin === new URL(url).origin && !canonical.username && !canonical.password
                    && !canonical.search && !canonical.hash) canonical_path = canonical.pathname;
            } catch {
                // Invalid canonical markup stays unconfirmed.
            }
        }
    }
    const noindex = /\b(?:noindex|none)\b/i;
    const robots = [...markup.querySelectorAll('meta[name]')].filter(meta => /^(robots|googlebot|bingbot)$/i.test(meta.name));
    const scripts = [...markup.querySelectorAll('script')];
    return {
        canonical_path,
        indexable: !noindex.test(response.headers.get('x-robots-tag') ?? '')
            && !robots.some(meta => noindex.test(meta.content)),
        has_ezstats: scripts.some(script => /(?:ezstats(?:\.v\d+)?(?:\.min)?\.js\b|\/t\.js\b|ezstats\.io\/)/i.test(script.getAttribute('src') ?? '')),
        has_google_analytics: scripts.some(script => /(?:googletagmanager\.com|google-analytics\.com|\bgtag\s*\(|\bGTM-[A-Z0-9]+\b)/i.test(
            [script.getAttribute('src'), script.getAttribute('data-gtm-id'), script.textContent].join(' '),
        )),
        has_quote_form: Boolean(markup.querySelector('form')),
        has_wordpress: [...markup.querySelectorAll('meta[name="generator" i]')].some(meta => /\bwordpress\b/i.test(meta.content))
            || Boolean(markup.querySelector('link[rel="https://api.w.org/"], [src*="/wp-includes/"], [src*="/wp-content/"]')),
    };
}
