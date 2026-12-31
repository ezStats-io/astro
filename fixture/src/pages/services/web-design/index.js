export function GET({ redirect }) {
    if (import.meta.env.PUBLIC_EZSTATS_FIXTURE_MIGRATION !== 'true') return new Response(null, { status: 404 });
    return redirect('/web-design/', 308);
}
