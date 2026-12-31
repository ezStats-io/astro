import node from '@astrojs/node';
import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import ezstats from '@ezstats/astro';
import { readClaimableState } from './claimable-state.mjs';

const claimable = readClaimableState();
const site = claimable?.origin ?? process.env.PUBLIC_EZSTATS_FIXTURE_ORIGIN;
if (!site || new URL(site).origin !== site || !site.startsWith('https://')) {
    throw new Error('PUBLIC_EZSTATS_FIXTURE_ORIGIN must be an exact HTTPS origin.');
}
if (claimable && process.env.PUBLIC_EZSTATS_FIXTURE_MIGRATION === 'true') {
    throw new Error('The claimable fixture requires a new site.');
}
const deployment = claimable ? { origin: site, collector: claimable.collector, site_id: claimable.site_id } : null;

export default defineConfig({
    site,
    trailingSlash: 'always',
    output: 'server',
    adapter: node({ mode: 'standalone' }),
    vite: { define: { 'import.meta.env.EZSTATS_CLAIMABLE_DEPLOYMENT': JSON.stringify(deployment) } },
    integrations: [ezstats({
        trackingToken: claimable ? undefined : process.env.PUBLIC_EZSTATS_FIXTURE_TRACKING_TOKEN,
        collectorOrigin: claimable?.collector ?? process.env.PUBLIC_EZSTATS_FIXTURE_COLLECTOR,
        paths: ['/quote/'],
        diagnostic: { release: process.env.PUBLIC_EZSTATS_FIXTURE_RELEASE, claimable: !!claimable },
    }), ...(claimable ? [{
        name: 'ezstats-claimable-proof',
        hooks: {
            'astro:config:setup': ({ injectRoute }) => injectRoute({
                pattern: claimable.proof_path,
                entrypoint: fileURLToPath(new URL('./src/lib/claim-proof.mjs', import.meta.url)),
                prerender: false,
            }),
        },
    }] : [])],
});
