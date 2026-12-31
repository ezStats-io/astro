import type { AstroIntegration } from 'astro';

export default function ezstats(): AstroIntegration;
export default function ezstats(options: {
    paths: string[];
} & (
    | { trackingToken: string; collectorOrigin?: string; diagnostic?: never }
    | { trackingToken: string; collectorOrigin: string; diagnostic: { release: string; claimable?: false } }
    | { trackingToken?: never; collectorOrigin: string; diagnostic: { release: string; claimable: true } }
)): AstroIntegration;
