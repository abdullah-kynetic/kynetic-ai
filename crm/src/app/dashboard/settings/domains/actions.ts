'use server';

import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { getDb } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { AppError, RateLimitedError, ValidationError } from '@/server/errors';
import {
  addHost,
  getHost,
  listHosts,
  recheckHost,
  removeHost,
  setCanonical,
  setRedirect
} from '@/server/hosts';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { isModuleEnabled } from '@/server/modules';
import { enforceRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { loadShellContext } from '@/server/shell';
import type { TenantContextInput } from '@/server/tenancy';
import { COPY, minutesFrom, type HostView } from './copy';
import { toView } from './view';

// SPEC-7-05 section 5 server actions for Settings > Domains. Kynetic staff (OQ-7-04 default) add,
// change and remove; a client owner may only ask for a check. View as client stays read-only.

export type DomainsResult =
  | { ok: true; hosts: HostView[]; notice?: string }
  | { ok: false; message: string };

const PATH = '/dashboard/settings/domains';

async function scope(): Promise<TenantContextInput | null> {
  const [h, ck] = await Promise.all([headers(), cookies()]);
  const shell = await loadShellContext(
    h,
    ck.get('tenant_id')?.value,
    undefined,
    ck.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell?.tenant) return null;
  return {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role,
    ...(shell.viewAs?.readOnly ? { readOnly: true } : {})
  };
}

function messageFor(e: unknown): string {
  if (e instanceof RateLimitedError) return COPY.tryAgain(minutesFrom(e.retryAfterSeconds));
  if (e instanceof ValidationError) return COPY.invalid;
  if (e instanceof AppError) {
    if (e.code === 'FORBIDDEN') return COPY.noPermission;
    if (e.code === 'NOT_FOUND') return COPY.error;
    if (e.code === 'CONFLICT') {
      const byReason: Record<string, string> = {
        in_use: COPY.inUse,
        limit: COPY.limit,
        not_active: COPY.notLive,
        is_canonical: COPY.isPrimary,
        no_canonical: COPY.noPrimary
      };
      return byReason[e.message] ?? COPY.error;
    }
    if (e.code === 'VALIDATION_FAILED') return COPY.invalid;
  }
  return COPY.error;
}

async function run(
  fn: (ctx: TenantContextInput) => Promise<unknown>,
  notice?: string
): Promise<DomainsResult> {
  const ctx = await scope();
  if (!ctx) return { ok: false, message: COPY.noPermission };
  if (!getEnv().CUSTOM_DOMAINS_ENABLED) return { ok: false, message: COPY.flagOff };
  try {
    if (!(await isModuleEnabled(ctx, 'custom_domains')))
      return { ok: false, message: COPY.moduleOff };
    await fn(ctx);
  } catch (e) {
    if (e instanceof AppError || e instanceof ValidationError)
      return { ok: false, message: messageFor(e) };
    throw e;
  }
  revalidatePath(PATH);
  const hosts = (await listHosts(ctx)).map(toView);
  return { ok: true, hosts, ...(notice ? { notice } : {}) };
}

export async function addDomainAction(hostname: string): Promise<DomainsResult> {
  return run(async (ctx) => {
    if (ctx.role !== 'admin' || ctx.readOnly) throw new AppError('FORBIDDEN');
    await enforceRateLimit(getDb(), RATE_LIMITS.hostAdd, ctx.tenantId);
    await addHost(ctx, String(hostname ?? ''));
  });
}

export async function recheckDomainAction(hostId: string): Promise<DomainsResult> {
  return run((ctx) => recheckHost(ctx, String(hostId ?? '')));
}

export async function setPrimaryDomainAction(hostId: string, on: boolean): Promise<DomainsResult> {
  return run((ctx) => setCanonical(ctx, String(hostId ?? ''), on === true));
}

export async function setRedirectDomainAction(hostId: string, on: boolean): Promise<DomainsResult> {
  return run((ctx) => setRedirect(ctx, String(hostId ?? ''), on === true));
}

/** The typed hostname must match the row exactly (section 5: typed confirmation). */
export async function removeDomainAction(hostId: string, typed: string): Promise<DomainsResult> {
  return run(async (ctx) => {
    const host = await getHost(ctx, String(hostId ?? ''));
    if (
      String(typed ?? '')
        .trim()
        .toLowerCase() !== host.hostname
    )
      throw new ValidationError({ confirm: ['mismatch'] });
    await removeHost(ctx, host.id);
  }, COPY.removed);
}
