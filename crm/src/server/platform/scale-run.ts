import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { handleLeadIntake, issueLeadWebhookSecret, signLeadBody } from '../leads';
import { listContacts } from '../contacts/service';
import { getDashboardMetrics } from '../metrics/dashboard';
import { withSystem } from '../tenancy';
import { processWebhookEvent } from '../webhooks';
import type { StorageAdapter } from '../adapters/storage';
import { runTenantDeletion } from './delete';
import type { ScaleTenant } from './scale-seed';

// SPEC-7-10 section 15: the load-test scenarios that run in-process against a guarded staging or local
// database. Each returns metrics only, never row contents. Scenarios that need the staging host and its
// metrics (CPU, disk, pg_stat_statements, soak) are run by a person from the runbook.

export const SCALE_SCENARIOS = ['dashboard_read', 'lead_intake'] as const;
export type ScaleScenario = (typeof SCALE_SCENARIOS)[number];

export type Latency = { count: number; p50: number; p95: number; p99: number; max: number };

const r = (n: number) => Math.round(n * 10) / 10;

/** Nearest-rank percentiles in milliseconds, rounded to 0.1 ms. */
export function latencyStats(samples: readonly number[]): Latency {
  if (samples.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const sorted = samples.toSorted((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!;
  return {
    count: sorted.length,
    p50: r(at(0.5)),
    p95: r(at(0.95)),
    p99: r(at(0.99)),
    max: r(sorted[sorted.length - 1]!)
  };
}

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value?: T; error?: unknown }> {
  const start = performance.now();
  try {
    const value = await fn();
    return { ms: performance.now() - start, value };
  } catch (error) {
    return { ms: performance.now() - start, error };
  }
}

export type DashboardReadResult = {
  scenario: 'dashboard_read';
  latency: Latency;
  errors: number;
  /** SPEC-7-10-I2: rows read under one client's context that belong to another client. Must be zero. */
  crossTenantRows: number;
};

/**
 * Every client loads the dashboard numbers and the contacts list at the same time, `rounds` times. All
 * clients run concurrently, so a tenant id left on a pooled connection would show as a cross-client row.
 */
export async function runDashboardRead(
  tenants: readonly ScaleTenant[],
  opts: { db: Db; rounds?: number; from?: string; to?: string }
): Promise<DashboardReadResult> {
  const rounds = opts.rounds ?? 3;
  const from = opts.from ?? '2026-11-01';
  const to = opts.to ?? '2026-12-31';
  const samples: number[] = [];
  let errors = 0;
  let crossTenantRows = 0;
  for (let round = 0; round < rounds; round++) {
    const results = await Promise.all(
      tenants.map((tenant) =>
        timed(async () => {
          const ctx = { tenantId: tenant.id, role: 'owner' as const };
          await getDashboardMetrics(ctx, from, to, { db: opts.db });
          const rows = await listContacts(ctx, { limit: 50 }, { db: opts.db });
          return rows.filter((row) => row.tenantId !== tenant.id).length;
        })
      )
    );
    for (const r of results) {
      samples.push(r.ms);
      if (r.error) errors++;
      else crossTenantRows += r.value ?? 0;
    }
  }
  return { scenario: 'dashboard_read', latency: latencyStats(samples), errors, crossTenantRows };
}

export type LeadIntakeResult = {
  scenario: 'lead_intake';
  latency: Latency;
  sent: number;
  accepted: number;
  duplicates: number;
  errors: number;
  processed: number;
  processErrors: number;
};

/**
 * Signed lead webhooks through the real intake path, `perTenant` per client, with a share of exact
 * replays (section 9: 5%). Signature checks stay on: the run issues each synthetic client a test secret.
 * Accepted events are then processed in-process, as the worker would.
 */
export async function runLeadIntake(
  tenants: readonly ScaleTenant[],
  opts: {
    db: Db;
    workerDb: Db;
    perTenant?: number;
    duplicateRate?: number;
    runId?: string;
    process?: boolean;
  }
): Promise<LeadIntakeResult> {
  const perTenant = opts.perTenant ?? 5;
  const duplicateRate = opts.duplicateRate ?? 0.05;
  const runId = opts.runId ?? Date.now().toString(36);
  const secrets = new Map<string, string>();
  for (const tenant of tenants)
    secrets.set(tenant.id, await issueLeadWebhookSecret(tenant.id, { db: opts.workerDb }));

  type Planned = { tenant: ScaleTenant; body: string; ip: string };
  const planned: Planned[] = [];
  let ipCounter = 0;
  tenants.forEach((tenant, ti) => {
    const bodies: string[] = [];
    for (let i = 0; i < perTenant; i++) {
      const n = ti * perTenant + i;
      bodies.push(
        JSON.stringify({
          externalId: `${runId}-${n}`,
          source: 'load_test',
          firstName: 'Synthetic',
          lastName: `Lead ${n}`,
          phone: `+1512555${String(100 + (n % 100)).padStart(4, '0')}`,
          serviceType: 'Synthetic job'
        })
      );
    }
    const replays = Math.round(bodies.length * duplicateRate);
    for (let i = 0; i < replays; i++) bodies.push(bodies[i % bodies.length]!);
    for (const body of bodies)
      planned.push({
        tenant,
        body,
        ip: `198.51.100.${(ipCounter++ % 250) + 1}`
      });
  });

  const samples: number[] = [];
  let accepted = 0;
  let duplicates = 0;
  let errors = 0;
  // One request per client at a time keeps each client inside its own per-minute cap while every client
  // runs at once.
  const byTenant = new Map<string, Planned[]>();
  for (const p of planned) byTenant.set(p.tenant.id, [...(byTenant.get(p.tenant.id) ?? []), p]);
  await Promise.all(
    [...byTenant.values()].map(async (list) => {
      for (const p of list) {
        const ts = Math.floor(Date.now() / 1000);
        const request = new Request(`http://localhost/api/hooks/leads/${p.tenant.id}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': p.ip,
            'x-kynetic-timestamp': String(ts),
            'x-kynetic-signature': signLeadBody(secrets.get(p.tenant.id)!, ts, p.body)
          },
          body: p.body
        });
        const r = await timed(() =>
          handleLeadIntake(request, p.tenant.id, { db: opts.db, workerDb: opts.workerDb })
        );
        samples.push(r.ms);
        if (r.error || !r.value || r.value.status !== 200) {
          errors++;
          continue;
        }
        const json = (await r.value.json()) as { data?: { status?: string } };
        if (json.data?.status === 'duplicate') duplicates++;
        else accepted++;
      }
    })
  );

  let processed = 0;
  let processErrors = 0;
  if (opts.process !== false) {
    const ids = (await withSystem(
      (tx) =>
        tx.execute(sql`select id from webhook_events where source = 'lead_webhook'
          and processed_at is null and tenant_id = any(${`{${tenants.map((t) => t.id).join(',')}}`}::uuid[])
          order by received_at`),
      { db: opts.workerDb }
    )) as unknown as { id: string }[];
    for (const { id } of ids) {
      try {
        await processWebhookEvent(id, { db: opts.workerDb });
        processed++;
      } catch {
        processErrors++;
      }
    }
  }
  return {
    scenario: 'lead_intake',
    latency: latencyStats(samples),
    sent: planned.length,
    accepted,
    duplicates,
    errors,
    processed,
    processErrors
  };
}

/**
 * A10: removes the synthetic clients through the SPEC-7-08 deletion job, which doubles as a deletion
 * rehearsal. Only clients named and slugged as synthetic can be opened this way (checked in SQL).
 */
export async function cleanupScaleTenants(
  tenants: readonly ScaleTenant[],
  opts: { workerDb: Db; storage?: StorageAdapter | null }
): Promise<{ deleted: number; failed: string[] }> {
  let deleted = 0;
  const failed: string[] = [];
  for (const tenant of tenants) {
    try {
      const [row] = (await withSystem(
        (tx) => tx.execute(sql`select platform_open_synthetic_deletion(${tenant.id}::uuid) as id`),
        { db: opts.workerDb }
      )) as unknown as { id: string }[];
      const result = await runTenantDeletion(row!.id, {
        db: opts.workerDb,
        storage: opts.storage
      });
      if (result.status === 'done') deleted++;
      else failed.push(tenant.slug);
    } catch {
      failed.push(tenant.slug);
    }
  }
  return { deleted, failed };
}

export type ScaleRunRecord = {
  gitSha: string;
  environment: 'staging' | 'local';
  tenantCount: number;
  scenario: string;
  durationSeconds: number;
  results: Record<string, unknown>;
  passed: boolean;
  notes?: string | null;
};

/** Writes one row to scale_test_runs as the system role. */
export async function recordScaleRun(workerDb: Db, run: ScaleRunRecord): Promise<string> {
  const [row] = (await withSystem(
    (tx) =>
      tx.execute(sql`select platform_record_scale_run(${run.gitSha}, ${run.environment},
        ${run.tenantCount}::int, ${run.scenario}, ${run.durationSeconds}::int,
        ${JSON.stringify(run.results)}::jsonb, ${run.passed}, ${run.notes ?? null}) as id`),
    { db: workerDb }
  )) as unknown as { id: string }[];
  return row!.id;
}

/** Working thresholds from section 16 (A4): p95 under 800 ms, errors under 0.5%. */
export function dashboardPassed(r: DashboardReadResult): boolean {
  const errorRate = r.latency.count === 0 ? 1 : r.errors / r.latency.count;
  return r.latency.p95 < 800 && errorRate < 0.005 && r.crossTenantRows === 0;
}

export function leadIntakePassed(r: LeadIntakeResult): boolean {
  const errorRate = r.sent === 0 ? 1 : r.errors / r.sent;
  return errorRate < 0.005 && r.processErrors === 0;
}
