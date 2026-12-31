export function GET() {
    return Response.json(
        { release: import.meta.env.PUBLIC_EZSTATS_FIXTURE_RELEASE },
        { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } },
    );
}
