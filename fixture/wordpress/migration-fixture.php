<?php
/**
 * Plugin Name: ezStats WordPress Migration Fixture
 * Description: Serves seeded migration pages on an explicitly configured local staging origin.
 */

if (!defined('ABSPATH')) {
    exit;
}

function ezstats_migration_fixture_origin(): ?string
{
    $origin = getenv('EZSTATS_WP_MIGRATION_FIXTURE_ORIGIN');
    if (!is_string($origin) || !preg_match('#^https://[a-z0-9.-]+\.test(?::[0-9]{1,5})?$#D', $origin)) {
        return null;
    }
    return $origin;
}

function ezstats_migration_fixture_pages(): array
{
    return [
        'services' => [
            'title' => 'Services',
            'content' => '<p>Website design and development services.</p><a href="/services/web-design/">Web design</a>',
        ],
        'services/web-design' => [
            'title' => 'Web design',
            'content' => '<p>Website design and development services.</p><a href="/request-quote/">Request a quote</a>',
        ],
        'request-quote' => [
            'title' => 'Request a quote',
            'content' => '<form action="/thank-you/" method="get"><label for="project">Project type</label><select id="project" name="project" required><option value="website">Website design</option></select><button type="submit">Request a quote</button></form>',
        ],
        'thank-you' => [
            'title' => 'Thanks for your request',
            'content' => '<p>Your quote request was accepted by the fixture.</p>',
        ],
    ];
}

add_action('template_redirect', function (): void {
    $origin = ezstats_migration_fixture_origin();
    if (!$origin || ($_SERVER['HTTP_HOST'] ?? '') !== substr($origin, strlen('https://'))) {
        return;
    }
    if (!in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true)) {
        return;
    }
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
    if ($path === '/robots.txt') {
        status_header(200);
        header('Content-Type: text/plain; charset=utf-8');
        echo "User-agent: *\nDisallow:\nSitemap: {$origin}/wp-sitemap.xml\n";
        exit;
    }
    if ($path === '/wp-sitemap.xml') {
        status_header(200);
        header('Content-Type: application/xml; charset=utf-8');
        echo '<?xml version="1.0" encoding="UTF-8"?>';
        echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
        foreach (array_keys(ezstats_migration_fixture_pages()) as $slug) {
            $page = get_page_by_path($slug);
            if ($page && $page->post_status === 'publish' && get_post_meta($page->ID, '_ezstats_fixture', true) === '1') {
                echo '<url><loc>' . esc_xml($origin . '/' . $slug . '/') . '</loc></url>';
            }
        }
        echo '</urlset>';
        exit;
    }

    $slug = trim($path ?? '', '/');
    if (!isset(ezstats_migration_fixture_pages()[$slug]) || $path !== '/' . $slug . '/') {
        return;
    }
    $page = get_page_by_path($slug);
    if (!$page || $page->post_status !== 'publish' || get_post_meta($page->ID, '_ezstats_fixture', true) !== '1') {
        return;
    }

    status_header(200);
    header('Content-Type: text/html; charset=utf-8');
    $tags = array_replace(wp_kses_allowed_html('post'), [
        'form' => ['action' => true, 'method' => true],
        'select' => ['id' => true, 'name' => true, 'required' => true],
        'option' => ['value' => true],
        'label' => ['for' => true],
        'button' => ['type' => true],
    ]);
    $trackingToken = getenv('EZSTATS_WP_MIGRATION_FIXTURE_TRACKING_TOKEN');
    $trackingToken = is_string($trackingToken) && preg_match('/\A(?:ez_)?[A-Za-z0-9]{32}\z/', $trackingToken)
        ? $trackingToken
        : null;

    ?>
    <!doctype html>
    <html lang="en">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="generator" content="WordPress <?php echo esc_attr(get_bloginfo('version')); ?>" />
        <link rel="canonical" href="<?php echo esc_url($origin . $path); ?>" />
        <title><?php echo esc_html($page->post_title); ?></title>
        <script type="application/x-fixture" src="/js/ezstats.v3.js"<?php if ($trackingToken) { ?> data-token="<?php echo esc_attr($trackingToken); ?>"<?php } ?>></script>
        <script type="application/x-fixture" src="https://www.googletagmanager.com/gtag/js?id=G-EZSTATSTEST"></script>
    </head>
    <body>
        <main>
            <h1><?php echo esc_html($page->post_title); ?></h1>
            <?php echo wp_kses($page->post_content, $tags); ?>
        </main>
    </body>
    </html>
    <?php
    exit;
}, 0);
