const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const allowedFields = ['run_id', 'run_token', 'scenario', 'submission_id'];
const quotePath = '/quote/';

function response(status, body) {
    return Response.json(body, {
        status,
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    });
}

async function readBody(request) {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let length = 0;
    let content = '';
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return JSON.parse(content + decoder.decode());
            length += value.byteLength;
            if (length > 1024) {
                await reader.cancel();
                return null;
            }
            content += decoder.decode(value, { stream: true });
        }
    } catch {
        return null;
    } finally {
        reader.releaseLock();
    }
}

export async function acceptQuote(request, { origin, collector, release, goalId, secret, claimable = false }, send = fetch) {
    if (request.headers.get('origin') !== origin) return response(403, { accepted: false });
    if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') {
        return response(415, { accepted: false });
    }

    const body = await readBody(request);
    if (!body || Object.keys(body).length !== allowedFields.length
        || !Object.keys(body).every(key => allowedFields.includes(key))
        || typeof body.run_id !== 'string' || !UUID.test(body.run_id)
        || typeof body.run_token !== 'string' || !/^[0-9a-f]{64}$/.test(body.run_token)
        || typeof body.submission_id !== 'string' || !UUID.test(body.submission_id)
        || body.scenario !== 'accepted') {
        return response(422, { accepted: false });
    }
    if ((!claimable && (!goalId || !UUID.test(goalId))) || !secret || !collector || !release) {
        return response(503, { accepted: false });
    }

    try {
        const route = claimable ? 'astro/claimable-runs' : 'astro-diagnostics';
        const result = await send(`${collector}/api/v1/${route}/${body.run_id}/quote`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'X-Ezstats-Fixture-Secret': secret,
            },
            body: JSON.stringify({
                run_token: body.run_token,
                submission_id: body.submission_id,
                release,
                page_url: origin + quotePath,
                ...(!claimable ? { goal_id: goalId } : {}),
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
        });
        if (!result.ok) return response(424, { accepted: false });
        const accepted = await result.json();
        if (accepted?.success !== true || accepted.accepted !== true
            || accepted.submission_id !== body.submission_id
            || typeof accepted.evidence_id !== 'string' || !UUID.test(accepted.evidence_id)) {
            return response(502, { accepted: false });
        }
        return response(200, {
            accepted: true,
            submission_id: accepted.submission_id,
            evidence_id: accepted.evidence_id,
        });
    } catch {
        return response(502, { accepted: false });
    }
}
