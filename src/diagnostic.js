const OWNER = Symbol.for('ezstats.astro.diagnostic');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function diagnosticRun() {
    const run = window.ezStatsAstroDiagnostic;
    if (typeof run?.id !== 'string' || !UUID.test(run.id)
        || typeof run.token !== 'string' || !/^[0-9a-f]{64}$/.test(run.token)) return null;
    return { id: run.id, token: run.token };
}

export function hasDiagnosticConsent() {
    return window.ezStatsAstroConsent === true && navigator.globalPrivacyControl !== true
        && navigator.doNotTrack !== '1' && window.doNotTrack !== '1';
}

export function installDiagnostic({ origin, collectorOrigin, trackingToken, paths, release, claimable = false }) {
    if (window[OWNER] || window.top !== window || location.origin !== origin || !window.crypto?.randomUUID) return;
    const run = diagnosticRun();
    if (!run) return;
    window[OWNER] = true;

    const send = () => {
        if (!hasDiagnosticConsent() || !paths.includes(location.pathname) || document.prerendering) return;

        // Each document navigation has its own IDs. HTTP transport retries use the same body.
        const payload = {
            run_token: run.token,
            release,
            ...(!claimable ? { token: trackingToken } : {}),
            tracker_version: 3,
            event: 'pageview',
            url: origin + location.pathname,
            sessionId: window.crypto.randomUUID(),
            event_id: window.crypto.randomUUID(),
            navigation_id: window.crypto.randomUUID(),
        };
        const route = claimable ? 'astro/claimable-runs' : 'astro-diagnostics';
        void fetch(`${collectorOrigin}/api/v1/${route}/${run.id}/events`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify(payload),
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
            keepalive: true,
        }).then(async response => {
            if (!response.ok) return;
            const result = await response.json();
            if (result?.success === true && typeof result.evidence_id === 'string' && UUID.test(result.evidence_id)) {
                document.dispatchEvent(new CustomEvent('ezstats:astro-diagnostic-pageview', { detail: result.evidence_id }));
            }
        }).catch(() => {});
    };

    const ready = () => {
        if (document.prerendering) {
            document.addEventListener('prerenderingchange', send, { once: true });
            return;
        }
        send();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
    else ready();
}
