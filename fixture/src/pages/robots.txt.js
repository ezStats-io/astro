export function GET({ site }) {
    if (import.meta.env.PUBLIC_EZSTATS_FIXTURE_MIGRATION !== 'true') {
        return new Response('User-agent: *\nDisallow: /\n', {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
    }
    return new Response(`User-agent: *\nDisallow:\nSitemap: ${new URL('/sitemap.xml', site).href}\n`, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
}
