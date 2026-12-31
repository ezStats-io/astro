<?php

if (PHP_SAPI !== 'cli') {
    exit;
}

$root = realpath($argv[1] ?? '');
if (!$root || !is_file($root . '/wp-load.php')) {
    fwrite(STDERR, "Pass the root of the disposable WordPress installation.\n");
    exit(1);
}
require $root . '/wp-load.php';
if (!function_exists('ezstats_migration_fixture_origin')
    || !($origin = ezstats_migration_fixture_origin())
    || rtrim(get_option('home'), '/') !== $origin
    || rtrim(get_option('siteurl'), '/') !== $origin) {
    fwrite(STDERR, "Install the fixture MU plugin and configure WordPress home and site URL for the exact local fixture origin.\n");
    exit(1);
}

foreach (array_keys(ezstats_migration_fixture_pages()) as $slug) {
    $existing = get_page_by_path($slug);
    if ($existing && get_post_meta($existing->ID, '_ezstats_fixture', true) !== '1') {
        fwrite(STDERR, "Existing non-fixture page would collide with {$slug}.\n");
        exit(1);
    }
}

$pageIds = [];
foreach (ezstats_migration_fixture_pages() as $slug => $page) {
    $parts = explode('/', $slug);
    $name = array_pop($parts);
    $parentId = $parts ? $pageIds[implode('/', $parts)] : 0;
    $existing = get_page_by_path($slug);
    // Preserve the fixed fixture form when the CLI runs without a WordPress user.
    $contentFilter = has_filter('content_save_pre', 'wp_filter_post_kses');
    if ($contentFilter !== false) {
        remove_filter('content_save_pre', 'wp_filter_post_kses', $contentFilter);
    }
    try {
        $result = wp_insert_post([
            'ID' => $existing ? $existing->ID : 0,
            'post_type' => 'page',
            'post_status' => 'publish',
            'post_title' => $page['title'],
            'post_name' => $name,
            'post_content' => $page['content'],
            'post_parent' => $parentId,
            'meta_input' => ['_ezstats_fixture' => '1'],
        ], true);
    } finally {
        if ($contentFilter !== false) {
            add_filter('content_save_pre', 'wp_filter_post_kses', $contentFilter);
        }
    }
    if (is_wp_error($result) || !$result) {
        fwrite(STDERR, "Could not publish {$slug}.\n");
        exit(1);
    }
    if (get_post_field('post_content', $result, 'raw') !== $page['content']) {
        fwrite(STDERR, "WordPress changed the seeded markup for {$slug}.\n");
        exit(1);
    }
    $pageIds[$slug] = $result;
}
echo 'Published ' . count($pageIds) . " WordPress fixture pages.\n";
