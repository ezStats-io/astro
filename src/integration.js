const NAME = '@ezstats/astro';

function httpsUrl(input, label) {
    const url = URL.parse(String(input ?? ''));
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new Error(`${NAME} requires ${label} to be an HTTPS URL without credentials, query or fragment.`);
    }
    return url;
}

function normalizePath(path) {
    return path.replace(/\/$/, '') || '/';
}

export default function ezstats(options) {
    if (options === undefined) return { name: NAME, hooks: {} };

    const { trackingToken, paths, collectorOrigin, diagnostic } = options;
    const claimable = diagnostic?.claimable === true;
    if (!claimable && (typeof trackingToken !== 'string' || !/^(?:ez_)?[A-Za-z0-9]{32}$/.test(trackingToken))) {
        throw new Error(`${NAME} requires the public tracking token from the existing site's tracking snippet.`);
    }
    if (diagnostic !== undefined
        && (!collectorOrigin || typeof diagnostic?.release !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(diagnostic.release))) {
        throw new Error(`${NAME} requires an explicit collectorOrigin and release for a diagnostic build.`);
    }
    const collector = httpsUrl(collectorOrigin ?? 'https://go.ezstats.io', 'collectorOrigin');
    if (collector.pathname !== '/') {
        throw new Error(`${NAME} requires collectorOrigin to contain only the origin.`);
    }
    if (!Array.isArray(paths) || paths.length === 0 || paths.some(path => !isFixedPath(path))) {
        throw new Error(`${NAME} requires an explicit paths list containing fixed public paths.`);
    }

    const approvedPaths = [...new Set(paths.map(normalizePath))];
    return {
        name: NAME,
        hooks: {
            'astro:config:setup': ({ command, config, injectScript }) => {
                if (command !== 'build') return;

                const site = httpsUrl(config.site, 'Astro config.site');
                const base = normalizePath(config.base);
                if (site.pathname !== '/' && normalizePath(site.pathname) !== base) {
                    throw new Error(`${NAME} requires the pathname in config.site to match Astro config.base.`);
                }
                if (base !== '/' && approvedPaths.some(path => path !== base && !path.startsWith(`${base}/`))) {
                    throw new Error(`${NAME} requires each tracked path to include Astro config.base.`);
                }

                const options = {
                    origin: site.origin,
                    collectorOrigin: collector.origin,
                    ...(!claimable ? { trackingToken } : {}),
                    paths: approvedPaths,
                };
                if (diagnostic) {
                    const diagnosticOptions = {
                        ...options,
                        paths: [...new Set(paths)],
                        release: diagnostic.release,
                        ...(claimable ? { claimable: true } : {}),
                    };
                    injectScript('page', `import { installDiagnostic } from '@ezstats/astro/diagnostic';\ninstallDiagnostic(${JSON.stringify(diagnosticOptions)});`);
                    return;
                }
                injectScript('page', `import { install } from '@ezstats/astro/browser';\ninstall(${JSON.stringify(options)});`);
            },
        },
    };
}

function isFixedPath(path) {
    return typeof path === 'string' && path.length <= 499 && /^\/[A-Za-z0-9._~/-]*$/.test(path)
        && !path.includes('//') && !path.split('/').some(segment => segment === '.' || segment === '..');
}
