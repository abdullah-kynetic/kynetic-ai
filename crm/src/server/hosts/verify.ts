import { eq, sql } from 'drizzle-orm';
import { audit } from '../audit';
import { getDb, getWorkerDb, type Db, type Tx } from '../db/client';
import { AppError, RateLimitedError } from '../errors';
import { consumeRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { tenantHosts } from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { enqueue, registerWorker, scheduleRecurring } from '../jobs';
import { notify } from '../notifications';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import {
  DnsLookupError,
  getHostProviders,
  isPrivateAddress,
  type DnsResolver,
  type TlsProbe
} from './providers';
import { clearHostCache, getHost, type TenantHost } from './service';
import { isApexHost } from './validation';

// SPEC-7-05 sections 6, 9 and 11: the DNS check, the certificate probe, and the jobs that run them.
// Provider calls run outside any database transaction; the status change is then applied under a row
// lock, and only when the status really changes is an event and an in-app notice written. That makes
// every job safe to repeat (SPEC-7-05-A9).

export const DOMAINS_SETTINGS_PATH = '/dashboard/settings/domains';
export const HOSTS_SWEEP_CRON = '*/5 * * * *';
export const PROBE_MAX_ATTEMPTS = 10;
const PROBE_RETRY_SECONDS = 120;

/** Codes stored in `last_error_code` and shown in plain words by the Domains screen. */
export type HostErrorCode =
  | 'DNS_NOT_FOUND'
  | 'TXT_MISMATCH'
  | 'DNS_WRONG_TARGET'
  | 'PRIVATE_ADDRESS'
  | 'CAA_BLOCKED'
  | 'DNS_TIMEOUT'
  | 'DNS_ERROR'
  | 'TLS_HANDSHAKE_FAILED'
  | 'TLS_WRONG_CERT'
  | 'TLS_EXPIRED'
  | 'ACME_RATE_LIMITED';

export type DnsCheck = { ok: true } | { ok: false; code: HostErrorCode; transient: boolean };

type HostRef = { tenantId: string; hostId: string };
type Deps = {
  db?: Db;
  dns?: DnsResolver;
  tls?: TlsProbe;
  now?: Date;
  /** Test seam: queue the certificate probe. The default joins the status change's transaction. */
  enqueueProbe?: (tx: Tx, ref: HostRef) => Promise<unknown>;
};

const stripDot = (s: string) => s.trim().toLowerCase().replace(/\.$/, '');

/** The DNS records a client is asked to create, in the order the screen shows them. */
export function dnsRecordsFor(host: Pick<TenantHost, 'hostname' | 'verifyToken'>) {
  const env = getEnv();
  const apex = isApexHost(host.hostname);
  const pointing =
    apex && env.CUSTOM_DOMAIN_PUBLIC_IPS.length > 0
      ? env.CUSTOM_DOMAIN_PUBLIC_IPS.map((ip) => ({
          type: ip.includes(':') ? ('AAAA' as const) : ('A' as const),
          name: host.hostname,
          value: ip
        }))
      : [{ type: 'CNAME' as const, name: host.hostname, value: env.CUSTOM_DOMAIN_TARGET }];
  return [
    ...pointing,
    { type: 'TXT' as const, name: `_kynetic-verify.${host.hostname}`, value: host.verifyToken }
  ];
}

/**
 * Proves control (the TXT token) and that the name points here (CNAME to our target, or only our own
 * public addresses). A name that answers with a private address can never verify (SSRF, section 12).
 * A CAA record that leaves out Let's Encrypt is reported before any certificate is tried.
 */
export async function checkHostDns(
  host: Pick<TenantHost, 'hostname' | 'verifyToken'>,
  dns: DnsResolver
): Promise<DnsCheck> {
  const env = getEnv();
  const target = stripDot(env.CUSTOM_DOMAIN_TARGET);
  const ours = new Set(env.CUSTOM_DOMAIN_PUBLIC_IPS.map((s) => s.toLowerCase()));
  try {
    const txt = await dns.txt(`_kynetic-verify.${host.hostname}`);
    if (txt.length === 0) return { ok: false, code: 'DNS_NOT_FOUND', transient: false };
    if (!txt.some((v) => v.trim() === host.verifyToken))
      return { ok: false, code: 'TXT_MISMATCH', transient: false };

    const cname = (await dns.cname(host.hostname)).map(stripDot);
    const addresses = [...(await dns.a(host.hostname)), ...(await dns.aaaa(host.hostname))];
    if (addresses.some(isPrivateAddress))
      return { ok: false, code: 'PRIVATE_ADDRESS', transient: false };
    if (cname.length > 0) {
      if (!cname.includes(target)) return { ok: false, code: 'DNS_WRONG_TARGET', transient: false };
    } else {
      if (addresses.length === 0) return { ok: false, code: 'DNS_NOT_FOUND', transient: false };
      if (ours.size === 0 || !addresses.every((ip) => ours.has(ip.toLowerCase())))
        return { ok: false, code: 'DNS_WRONG_TARGET', transient: false };
    }

    // CAA tree climbing (RFC 8659): the closest name that has any CAA record decides.
    const labels = host.hostname.split('.');
    for (let i = 0; i < labels.length - 1; i++) {
      const issue = (await dns.caa(labels.slice(i).join('.'))).filter((c) => c.tag === 'issue');
      if (issue.length === 0) continue;
      if (!issue.some((c) => stripDot(c.value.split(';')[0] ?? '') === 'letsencrypt.org'))
        return { ok: false, code: 'CAA_BLOCKED', transient: false };
      break;
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof DnsLookupError) return { ok: false, code: e.code, transient: true };
    throw e;
  }
}

const NOTICE: Record<string, { title: string; body: string }> = {
  dns_verified: {
    title: 'Your domain is verified',
    body: 'We are getting the security certificate for your domain now. This usually takes under 2 minutes.'
  },
  active: {
    title: 'Your domain is live',
    body: 'Your public pages now open on your own web address.'
  },
  cert_failed: {
    title: 'Your domain needs attention',
    body: 'We could not get a security certificate for your domain. Open Domains to see why.'
  },
  dns_lost: {
    title: 'Your domain records changed',
    body: 'Your DNS records no longer point to Kynetic. Your pages still open on the Kynetic address until you fix them.'
  }
};

/** Status change with its audit row, event and in-app notice (in-app only, section 7: no email). */
async function transition(
  tx: Tx,
  host: TenantHost,
  to: 'dns_verified' | 'cert_pending' | 'active' | 'cert_failed' | 'dns_lost',
  extra: Partial<typeof tenantHosts.$inferInsert>
) {
  await tx
    .update(tenantHosts)
    .set({
      ...extra,
      status: to,
      statusChangedAt: sql`now()`,
      lastCheckedAt: sql`now()`,
      updatedAt: sql`now()`
    })
    .where(eq(tenantHosts.id, host.id));
  await audit(tx, {
    action: `host.${to}`,
    entity: 'tenant_host',
    entityId: host.id,
    before: { status: host.status },
    after: { status: to, code: extra.lastErrorCode ?? null }
  });
  clearHostCache(host.hostname);
  if (to === 'cert_pending') return;
  await emitEvent(tx, {
    name: `host.${to}`,
    tenantId: host.tenantId,
    actor: { type: 'system' },
    payload: { hostId: host.id }
  });
  await notify(
    tx,
    { type: 'action_needed', ...NOTICE[to]!, link: DOMAINS_SETTINGS_PATH },
    { enqueueEmail: async () => undefined }
  );
}

async function loadHost(ref: HostRef, db: Db | undefined): Promise<TenantHost | null> {
  const [row] = await withTenant(
    { tenantId: ref.tenantId, role: 'system' },
    (tx) => tx.select().from(tenantHosts).where(eq(tenantHosts.id, ref.hostId)).limit(1),
    { db }
  );
  return row ?? null;
}

/** Runs the change only if the row is still in the status the provider call was made for. */
async function applyIfUnchanged(
  ref: HostRef,
  seen: string,
  db: Db | undefined,
  fn: (tx: Tx, host: TenantHost) => Promise<void>
): Promise<boolean> {
  return withTenant(
    { tenantId: ref.tenantId, role: 'system' },
    async (tx) => {
      const [host] = await tx
        .select()
        .from(tenantHosts)
        .where(eq(tenantHosts.id, ref.hostId))
        .for('update')
        .limit(1);
      if (!host || host.status !== seen) return false;
      await fn(tx, host);
      return true;
    },
    { db }
  );
}

const defaultEnqueueProbe = (tx: Tx, ref: HostRef) =>
  enqueue(
    'hosts.probe',
    { ...ref, attempt: 1 },
    { tx, startAfter: 60, singletonKey: `probe:${ref.hostId}` }
  );

export type VerifyOutcome =
  | 'skipped'
  | 'verified'
  | 'still_waiting'
  | 'cert_failed'
  | 'still_active'
  | 'dns_lost';

/** One DNS check of one host (job `hosts.verify`, the sweep, and Check now). */
export async function verifyHost(ref: HostRef, deps: Deps = {}): Promise<VerifyOutcome> {
  const host = await loadHost(ref, deps.db);
  if (!host) return 'skipped';
  const waiting = ['pending_dns', 'cert_failed', 'dns_lost'].includes(host.status);
  if (!waiting && host.status !== 'active') return 'skipped'; // removed, or the probe owns it
  const check = await checkHostDns(host, deps.dns ?? getHostProviders().dns);
  let outcome: VerifyOutcome = 'skipped';
  await applyIfUnchanged(ref, host.status, deps.db, async (tx, row) => {
    if (check.ok) {
      if (row.status === 'active') {
        outcome = 'still_active';
        await tx
          .update(tenantHosts)
          .set({ lastCheckedAt: sql`now()`, lastErrorCode: null, updatedAt: sql`now()` })
          .where(eq(tenantHosts.id, row.id));
        return;
      }
      outcome = 'verified';
      await transition(tx, row, 'dns_verified', {
        verifiedAt: sql`now()` as never,
        lastErrorCode: null
      });
      await (deps.enqueueProbe ?? defaultEnqueueProbe)(tx, ref);
      return;
    }
    const lostForGood = row.status === 'active' && !check.transient;
    if (lostForGood) {
      outcome = 'dns_lost';
      await transition(tx, row, 'dns_lost', { lastErrorCode: check.code });
      return;
    }
    if (check.code === 'CAA_BLOCKED' && row.status !== 'cert_failed') {
      outcome = 'cert_failed';
      await transition(tx, row, 'cert_failed', { lastErrorCode: check.code });
      return;
    }
    outcome = row.status === 'active' ? 'still_active' : 'still_waiting';
    await tx
      .update(tenantHosts)
      .set({ lastCheckedAt: sql`now()`, lastErrorCode: check.code, updatedAt: sql`now()` })
      .where(eq(tenantHosts.id, row.id));
  });
  return outcome;
}

export type ProbeOutcome = 'skipped' | 'active' | 'retry' | 'cert_failed';

/**
 * The first TLS handshake makes Caddy issue the certificate (on-demand TLS). A good certificate for
 * the name moves the host to `active`; after PROBE_MAX_ATTEMPTS failures it is `cert_failed`.
 */
export async function probeHost(
  ref: HostRef,
  attempt: number,
  deps: Deps = {}
): Promise<ProbeOutcome> {
  let host = await loadHost(ref, deps.db);
  if (!host || (host.status !== 'dns_verified' && host.status !== 'cert_pending')) return 'skipped';
  if (host.status === 'dns_verified') {
    await applyIfUnchanged(ref, 'dns_verified', deps.db, (tx, row) =>
      transition(tx, row, 'cert_pending', {})
    );
    host = { ...host, status: 'cert_pending' };
  }
  const env = getEnv();
  const now = deps.now ?? new Date();
  const result = await (deps.tls ?? getHostProviders().tls).handshake(
    host.hostname,
    env.CUSTOM_DOMAIN_PUBLIC_IPS[0] ?? ''
  );
  let code: HostErrorCode | null = null;
  if (!result.ok) code = result.code;
  else if (!result.subjectNames.includes(host.hostname)) code = 'TLS_WRONG_CERT';
  else if (result.validTo.getTime() <= now.getTime()) code = 'TLS_EXPIRED';

  let outcome: ProbeOutcome = 'skipped';
  await applyIfUnchanged(ref, 'cert_pending', deps.db, async (tx, row) => {
    if (!code) {
      outcome = 'active';
      await transition(tx, row, 'active', {
        activatedAt: sql`now()` as never,
        lastErrorCode: null
      });
      return;
    }
    if (attempt >= PROBE_MAX_ATTEMPTS) {
      outcome = 'cert_failed';
      await transition(tx, row, 'cert_failed', { lastErrorCode: code });
      return;
    }
    outcome = 'retry';
    await tx
      .update(tenantHosts)
      .set({ lastCheckedAt: sql`now()`, lastErrorCode: code, updatedAt: sql`now()` })
      .where(eq(tenantHosts.id, row.id));
  });
  return outcome;
}

/** Every host due a check (section 6 schedule), across tenants. Ids only. */
export async function runHostsSweep(deps: Deps = {}): Promise<{ checked: number }> {
  const db = deps.db ?? getWorkerDb();
  const due = await withSystem(
    (tx) =>
      tx.execute<{ host_id: string; tenant_id: string }>(
        sql`select host_id, tenant_id from host_checks_due(200)`
      ),
    { db }
  );
  let checked = 0;
  for (const r of Array.from(due)) {
    await verifyHost({ tenantId: r.tenant_id, hostId: r.host_id }, { ...deps, db });
    checked += 1;
  }
  return { checked };
}

/**
 * "Check now" on the Domains screen (SPEC-7-05 section 5): one DNS check at once, at most 6 an hour per
 * host. Owners may ask too, because a check changes nothing they own; it only reads public DNS.
 */
export async function recheckHost(
  ctx: TenantContextInput,
  hostId: string,
  deps: Deps = {}
): Promise<{ host: TenantHost; outcome: VerifyOutcome }> {
  if (ctx.readOnly || (ctx.role !== 'admin' && ctx.role !== 'owner'))
    throw new AppError('FORBIDDEN');
  const host = await getHost(ctx, hostId, { db: deps.db });
  const hit = await consumeRateLimit(
    deps.db ?? getDb(),
    RATE_LIMITS.hostRecheck,
    host.id,
    deps.now
  );
  if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
  const outcome = await verifyHost({ tenantId: ctx.tenantId, hostId: host.id }, deps);
  return { host: await getHost(ctx, hostId, { db: deps.db }), outcome };
}

type ProbePayload = HostRef & { attempt?: number };

/** The three jobs no-op while CUSTOM_DOMAINS_ENABLED is off (kill switch, section 8). */
export async function registerHostWorkers(): Promise<void> {
  await registerWorker<HostRef>('hosts.verify', async (job) => {
    if (!getEnv().CUSTOM_DOMAINS_ENABLED) return;
    await verifyHost(job, { db: getWorkerDb() });
  });
  await registerWorker<ProbePayload>('hosts.probe', async (job) => {
    if (!getEnv().CUSTOM_DOMAINS_ENABLED) return;
    const attempt = job.attempt ?? 1;
    const out = await probeHost(job, attempt, { db: getWorkerDb() });
    if (out === 'retry')
      await enqueue(
        'hosts.probe',
        { tenantId: job.tenantId, hostId: job.hostId, attempt: attempt + 1 },
        { startAfter: PROBE_RETRY_SECONDS, singletonKey: `probe:${job.hostId}:${attempt + 1}` }
      );
  });
  await registerWorker('hosts.sweep', async () => {
    if (!getEnv().CUSTOM_DOMAINS_ENABLED) return;
    await runHostsSweep();
  });
}

export async function scheduleHostsSweep(): Promise<void> {
  await scheduleRecurring('worker', 'hosts.sweep', HOSTS_SWEEP_CRON, {}, 'hosts-sweep');
}
