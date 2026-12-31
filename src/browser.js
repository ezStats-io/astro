const OWNER = Symbol.for('ezstats.astro.pageviews');
const CONSENT = 'ezstats:astro-consent';
const IDLE_LIMIT = 30 * 60 * 1000;

export function install({ origin, collectorOrigin, trackingToken, paths }) {
    if (window[OWNER] || window.top !== window || location.origin !== origin || 'ezStatsAstroDiagnostic' in window) return;
    window[OWNER] = true;

    const approved = new Set(paths);
    const sessionKey = `ezstats_astro_session:${trackingToken}`;
    let session;
    let initial = true;
    let swapped = false;

    function clearSession() {
        session = undefined;
        try {
            sessionStorage.removeItem(sessionKey);
        } catch {
            // Tracking also works without access to sessionStorage.
        }
    }

    function hasConsent() {
        return window.ezStatsAstroConsent === true && navigator.globalPrivacyControl !== true
            && navigator.doNotTrack !== '1' && window.doNotTrack !== '1';
    }

    function track() {
        if (!hasConsent()) {
            clearSession();
            return;
        }

        const path = location.pathname.replace(/\/$/, '') || '/';
        if (!approved.has(path) || legacyTrackerPresent(collectorOrigin, trackingToken) || !window.crypto?.randomUUID) return;

        const now = Date.now();
        try {
            session = JSON.parse(sessionStorage.getItem(sessionKey)) ?? session;
        } catch {
            // Keep an in-memory session when storage is inaccessible.
        }
        if (!validSession(session, now)) {
            session = { id: window.crypto.randomUUID(), sequence: 0 };
        }
        session.sequence += 1;
        session.lastSeen = now;
        try {
            sessionStorage.setItem(sessionKey, JSON.stringify(session));
        } catch {
            // Keep an in-memory session when storage is inaccessible.
        }

        const payload = {
            token: trackingToken,
            event: 'pageview',
            tracker_version: 3,
            url: origin + location.pathname,
            event_id: window.crypto.randomUUID(),
            sessionId: session.id,
            page_sequence: session.sequence,
        };
        void fetch(`${collectorOrigin}/events`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify(payload),
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
            keepalive: true,
        }).catch(() => {});
    }

    function ready() {
        if ((!initial && !swapped) || document.prerendering) return;
        initial = false;
        swapped = false;
        track();
    }

    document.addEventListener(CONSENT, () => {
        if (!hasConsent()) clearSession();
    });
    document.addEventListener('astro:after-swap', () => { swapped = true; });
    document.addEventListener('astro:page-load', ready);
    window.addEventListener('pageshow', event => {
        if (event.persisted) track();
    });
    document.addEventListener('prerenderingchange', ready, { once: true });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', ready, { once: true });
    } else {
        ready();
    }
}

function validSession(session, now) {
    return session && typeof session.id === 'string' && /^[A-Za-z0-9._:-]{8,100}$/.test(session.id)
        && Number.isInteger(session.sequence) && session.sequence >= 0 && session.sequence < 2147483647
        && Number.isFinite(session.lastSeen) && now >= session.lastSeen && now - session.lastSeen < IDLE_LIMIT;
}

function legacyTrackerPresent(collectorOrigin, trackingToken) {
    if (window.ezStats || window.ezStatsToken || window.ezStatsConfig?.token) return true;

    return Array.from(document.scripts).some(script => {
        if (!script.src) return false;
        try {
            const url = new URL(script.src);
            return /\/ezstats(?:\.v3|\.min)?\.js$/.test(url.pathname)
                || (url.origin === collectorOrigin && ['/js/s.js', '/t.js'].includes(url.pathname))
                || script.dataset.token === trackingToken;
        } catch {
            return false;
        }
    });
}
