// SPEC-7-10 section 5 and A1: the load test refuses to start unless every database it would touch is on
// the staging allow-list, providers are stubs and outbound sending is off. An empty allow-list refuses.
// The check reads plain environment values so it runs before any connection is opened.

/** Reads SCALE_TEST_ALLOWED_HOSTS, PROVIDER_MODE, OUTBOUND_ENABLED and the three database URLs. */
export type ScaleGuardEnv = Readonly<Record<string, string | undefined>>;

export type ScaleGuardRefusal =
  | 'NO_ALLOW_LIST'
  | 'NO_DATABASE_URL'
  | 'HOST_NOT_ALLOWED'
  | 'BAD_DATABASE_URL'
  | 'PROVIDER_NOT_STUB'
  | 'OUTBOUND_ENABLED';

export type ScaleGuardResult =
  | { ok: true; hosts: string[]; environment: 'staging' | 'local' }
  | { ok: false; reason: ScaleGuardRefusal; detail: string };

const URL_KEYS = ['DATABASE_URL', 'DATABASE_URL_WORKER', 'DATABASE_URL_SEED'] as const;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function parseAllowedHosts(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

function hostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host || null;
  } catch {
    return null;
  }
}

/** True only for the exact string "false"; anything else, missing included, counts as on. */
function outboundOff(value: string | undefined): boolean {
  return (value ?? '').trim().toLowerCase() === 'false';
}

export function checkScaleGuard(env: ScaleGuardEnv): ScaleGuardResult {
  const allowed = parseAllowedHosts(env.SCALE_TEST_ALLOWED_HOSTS);
  if (allowed.length === 0)
    return {
      ok: false,
      reason: 'NO_ALLOW_LIST',
      detail: 'SCALE_TEST_ALLOWED_HOSTS is empty, so the load test does not run.'
    };
  if ((env.PROVIDER_MODE ?? '').trim().toLowerCase() !== 'stub')
    return {
      ok: false,
      reason: 'PROVIDER_NOT_STUB',
      detail: 'PROVIDER_MODE must be stub for a load test.'
    };
  if (!outboundOff(env.OUTBOUND_ENABLED))
    return {
      ok: false,
      reason: 'OUTBOUND_ENABLED',
      detail: 'OUTBOUND_ENABLED must be false for a load test.'
    };
  const urls = URL_KEYS.map((k) => [k, env[k]] as const).filter(([, v]) => !!v);
  if (urls.length === 0)
    return { ok: false, reason: 'NO_DATABASE_URL', detail: 'No database URL is set.' };
  const hosts: string[] = [];
  for (const [key, url] of urls) {
    const host = hostOf(url!);
    if (!host) return { ok: false, reason: 'BAD_DATABASE_URL', detail: `${key} is not a URL.` };
    if (!allowed.includes(host))
      return {
        ok: false,
        reason: 'HOST_NOT_ALLOWED',
        detail: `${key} points at a host that is not on SCALE_TEST_ALLOWED_HOSTS.`
      };
    if (!hosts.includes(host)) hosts.push(host);
  }
  const environment = hosts.every((h) => LOCAL_HOSTS.has(h)) ? 'local' : 'staging';
  return { ok: true, hosts, environment };
}
