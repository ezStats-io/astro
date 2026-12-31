# ezStats Astro pilot

This package supports pageviews on explicitly approved routes of an existing ezStats site. Astro 6.4.8, 7.4.0 and 7.5.2 passed static Chrome checks and Node SSR builds. The Astro integration handles document loads and completed `ClientRouter` navigations. It uses the existing `/events` collector.

## Get a verified pageview and a claim link

With the site owner's authorization, ask your coding agent:

> Add ezStats pageviews to this Astro project. Keep its existing consent policy and approved paths. Verify one pageview on an authorized deployment, then hand me the claim link. Ask before deploying if you do not already have approval.

Create a standalone SSR test project with Node.js 24:

```sh
npm exec --yes --package=@ezstats/astro@0.1.0 -- ezstats-astro init-fixture ./ezstats-astro-fixture
```

Use [ezStats Site Check](https://github.com/ezStats-io/mcp#claimable-astro-setup) for the claimable setup commands. A claim link transfers an authorized, verified temporary site to its owner.

## Manual setup

The first public source release includes an [Astro 0.1.1 GitHub package archive](https://github.com/ezStats-io/astro/releases/download/v0.1.0/ezstats-astro-0.1.1.tgz). Install that URL in place of the npm package name to try this update. When building a generated fixture from the archive, set its `@ezstats/astro` dependency to the same archive URL before running `npm install`.

On 0.1.1, a bare `ezstats()` registration does not install browser tracking. Configure the public token, approved paths, origin and consent signal to enable collection.

Install `@ezstats/astro` with your project's package manager. From an npm project, run `npm install @ezstats/astro`.

Obtain the site's public `data-token` from its existing tracking snippet. Set it as `trackingToken` in a single integration registration. Keep the same token and property during a migration. Remove old ezStats snippets and tags from all layouts, tag-manager containers, plugins and host-level injection before registering this adapter. Leave other providers and the consent manager in their existing configuration. The adapter skips collection when it detects an existing ezStats tracker, but runtime checks cannot reliably see every tag that a container might inject later.

```js
import { defineConfig } from 'astro/config';
import ezstats from '@ezstats/astro';

export default defineConfig({
    site: 'https://example.com',
    base: '/services',
    integrations: [
        ezstats({
            trackingToken: 'REPLACE_WITH_PUBLIC_DATA_TOKEN',
            paths: ['/services/', '/services/quote/'],
        }),
    ],
});
```

Use the site's HTTPS production origin in `site` and include the Astro base in each approved path. Choose fixed public routes that contain no personal or confidential information. The adapter accepts the trailing-slash variants of approved paths and sends the actual pathname with the origin. Only builds get the adapter module. A deployed build checks the exact origin at runtime, so a separate preview hostname stays silent. Keep previews off approved paths if they share the production origin.

### Consent

The adapter waits for an affirmative signal so an installation cannot override the site owner’s existing analytics consent policy. Use the site's existing consent manager to set `window.ezStatsAstroConsent` to the current analytics decision. Set it early enough for the first eligible pageview, and update it and dispatch the event below on every decision change. Until the flag is strictly `true`, the adapter sends no pageviews. Granting analytics consent takes effect on the next eligible navigation. Withdrawal clears the adapter's session state and stops subsequent sends. The adapter also honors Global Privacy Control and Do Not Track when present.

```js
function syncEzStatsConsent(analyticsAllowed) {
    window.ezStatsAstroConsent = analyticsAllowed === true;
    document.dispatchEvent(new Event('ezstats:astro-consent'));
}
```

The pageview body contains the public token, an approved origin and path, a random session ID and event ID, the page sequence and protocol fields. It omits query strings, fragments, referrer data, form data and persistent visitor identifiers. The browser sends each request with credentials omitted and no HTTP referrer. The service's normal ingestion and reporting rules apply, including its standard derivation of visitor and browser context from the incoming request.

The tested Astro build emits a same-origin module. Check that the site's existing CSP allows the Astro-generated script and a connection to the collector origin, which defaults to `https://go.ezstats.io`. The integration makes no CSP changes. For a confirmed deployment against another ezStats instance, configure its HTTPS origin with `collectorOrigin`.

## Verification and limits

The normal tracker covers pageviews. Goals, engagement, attribution, funnels, heatmaps and conversion deduplication remain outside the standard installation. Normal pageviews count under the property's existing plan. Use the dedicated staging fixture below for deploy and quote diagnostics.

From this package directory, `npm test` runs the dependency-free configuration tests. Install the package's development dependencies, run `npx playwright install chromium`, then run `npm run test:browser` to build temporary static and SSR fixtures and exercise the static output in Chromium. The browser fixture intercepts all network requests and sends no data to ezStats. The application-level `AstroPageviewCollectorTest` verifies persistence and event ID deduplication through the actual Laravel collector separately.

## Isolated staging fixture

The dedicated Node SSR fixture exercises both an Astro deployment and a controlled quote endpoint. Build it from this package using the following environment settings. Deploy the generated `fixture/dist` directory behind the fixture's configured HTTPS origin and run its standalone server with `npm run fixture:serve`.

| Stage | Environment | Value |
| --- | --- | --- |
| Build | `PUBLIC_EZSTATS_FIXTURE_ORIGIN` | Exact HTTPS fixture origin, including a nondefault port when applicable |
| Build | `PUBLIC_EZSTATS_FIXTURE_COLLECTOR` | Exact HTTPS collector origin |
| Build | `PUBLIC_EZSTATS_FIXTURE_TRACKING_TOKEN` | Public tracking token of the authorized fixture property |
| Build | `PUBLIC_EZSTATS_FIXTURE_RELEASE` | Deployment revision, such as the Git SHA |
| Serve | `ASTRO_DIAGNOSTIC_GOAL_ID` | Active goal UUID from that property |
| Serve | `ASTRO_DIAGNOSTIC_FIXTURE_SECRET` | Server-side credential shared with the diagnostic collector |

Run `npm run fixture:build` with the build settings before deployment. The installed adapter uses its diagnostic module exclusively for this fixture. Open the standalone fixture at `/quote/` to see the synthetic form. Configure the exact fixture origin in the diagnostic collector too. Keep the fixture on its designated staging origin and restrict access at the deployment boundary.

Install the Playwright Chromium browser and run `npm run fixture:verify` with `EZSTATS_FIXTURE_ORIGIN`, `EZSTATS_COLLECTOR_ORIGIN`, `EZSTATS_SITE_ID`, `EZSTATS_GOAL_ID`, `EZSTATS_RELEASE`, and an authorized `EZSTATS_API_KEY`. Supply the management key through the environment. The runner checks the deployed release marker, starts an isolated run, grants analytics through the fixture UI, submits invalid and accepted synthetic cases, retries the accepted submission, and checks the persisted receipt against the browser responses. An accepted fixture quote demonstrates application acceptance and matching goal evidence in the diagnostic ledger. Customer delivery and CRM remain outside fixture scope.

For loopback staging with a custom certificate, set `NODE_EXTRA_CA_CERTS` to the trusted certificate and `EZSTATS_CHROMIUM_CERT_SPKI` to its base64 SHA-256 public key pin. `EZSTATS_CHROMIUM_RESOLVER_RULES` can map the configured fixture hostname to the loopback address, and `EZSTATS_FIXTURE_CHROMIUM` can select an installed executable. A hosted staging deployment with public DNS and a trusted certificate uses the default Chromium settings.

## WordPress migration

Use the [WordPress-to-Astro migration toolkit](https://github.com/ezStats-io/wordpress-to-astro) to
capture the mapped WordPress pages before switching the site origin and to
verify redirects, the original goal, and isolated quote evidence after the
Astro build is served.
