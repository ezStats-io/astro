export function GET() {
    if (import.meta.env.PUBLIC_EZSTATS_FIXTURE_MIGRATION !== 'true') return new Response(null, { status: 404 });
    return new Response('The quote receipt now appears on the quote form.', {
        status: 410,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' },
    });
}
