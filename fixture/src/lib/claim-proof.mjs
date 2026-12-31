import { deployedClaimableState } from '../../claimable-state.mjs';

export function GET({ request }) {
    const state = deployedClaimableState(import.meta.env.EZSTATS_CLAIMABLE_DEPLOYMENT);
    if (!state || new URL(request.url).pathname !== state.proof_path) {
        return new Response(null, { status: 404 });
    }
    return Response.json({ proof_token: state.proof_token }, {
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    });
}
