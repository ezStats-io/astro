import { constants, openSync, closeSync, fstatSync, readSync } from 'node:fs';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const secret = /^[0-9a-f]{64}$/;
const maxBytes = 32_768;

function validOrigin(value) {
    const url = typeof value === 'string' ? URL.parse(value) : null;
    return url?.protocol === 'https:' && url.origin === value;
}

function validToken(value) {
    return typeof value === 'string' && secret.test(value);
}

export function readClaimableState(env = process.env, { runner = false } = {}) {
    const path = env.EZSTATS_CLAIMABLE_STATE;
    if (!path) return null;
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let state;
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || (stat.mode & 0o077) || stat.size > maxBytes) {
            throw new Error('Use a private claimable state file with permissions 0600.');
        }
        const buffer = Buffer.alloc(maxBytes + 1);
        const count = readSync(fd, buffer, 0, buffer.length, 0);
        if (count !== stat.size) throw new Error('The claimable state file changed while reading.');
        try {
            state = JSON.parse(buffer.subarray(0, count).toString());
        } catch {
            throw new Error('The claimable state file contains invalid JSON.');
        }
    } finally {
        closeSync(fd);
    }
    if (state?.schema_version !== 1 || !validOrigin(state.origin) || !validOrigin(state.collector)
        || typeof state.site_id !== 'string' || !uuid.test(state.site_id)
        || state.proof_path !== `/.well-known/ezstats-claim-${state.site_id}.json`
        || !validToken(state.proof_token) || !validToken(state.fixture_secret)
        || (runner && !validToken(state.setup_token))
        || typeof state.expires_at !== 'string' || !Number.isFinite(Date.parse(state.expires_at))) {
        throw new Error('The claimable state file does not contain valid fixture credentials.');
    }
    return state;
}

export function deployedClaimableState(deployment) {
    if (!deployment) return null;
    const state = readClaimableState();
    if (!state || state.origin !== deployment.origin || state.collector !== deployment.collector
        || state.site_id !== deployment.site_id) return null;
    return state;
}
