# WordPress migration fixture

Use a disposable WordPress installation on an HTTPS `.test` origin. Set the WordPress home and site URL to that origin and preserve its Host header at the WordPress server.

Copy `migration-fixture.php` into `wp-content/mu-plugins/`. Set `EZSTATS_WP_MIGRATION_FIXTURE_ORIGIN` to the exact origin, including a nondefault port, in both the WordPress process and the seeding shell. Run `php seed.php /path/to/wordpress` from this directory to publish the fixture pages. The seed refuses a collision with a page it did not create.

Set `EZSTATS_WP_MIGRATION_FIXTURE_TRACKING_TOKEN` in the WordPress process to the site's existing public tracking token if available. The WordPress and Astro pages render inert tag markers so the pilot can inspect the old ezStats tag and the unchanged Google tag identifier without contacting an analytics provider. Actual Astro pageview and quote verification uses the separate ezStats diagnostic collector.

Build the Astro successor with `PUBLIC_EZSTATS_FIXTURE_MIGRATION=true` and the same HTTPS origin. The migration build publishes canonical, indexable service and quote pages on the disposable host. The controlled form accepts fixture scenarios only.

| WordPress route | Astro behavior |
| --- | --- |
| `/services/web-design/` | 308 to `/web-design/` |
| `/request-quote/` | 308 to `/quote/` |
| `/thank-you/` | 410. Accepted quotes display a receipt in the form. |
| `/wp-sitemap.xml` | Use the successor sitemap at `/sitemap.xml`. |
