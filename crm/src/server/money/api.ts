import { contactsActorScope } from '@/server/contacts';
import { getDb } from '@/server/db/client';
import { can, type Action } from '@/server/auth/permissions';
import { AppError, RateLimitedError } from '@/server/errors';
import { clientIp } from '@/server/security/with-api';
import { consumeRateLimit, type RateLimitRule } from '@/server/security/rate-limit';
import { uuidSchema } from '@/server/validation';

// Shared by the quote, invoice and schedule routes (SPEC-3-04, 3-05, 3-06).

export const PUBLIC_VIEW_RULE: RateLimitRule = {
  name: 'money_public_view',
  limit: 30,
  windowSeconds: 60
};
export const PUBLIC_ACCEPT_RULE: RateLimitRule = {
  name: 'money_public_accept',
  limit: 5,
  windowSeconds: 60
};

/** The signed-in tenant scope. `write` needs tenant_data.write; `action` adds a matrix check (owner-only actions). */
export async function moneyScope(
  request: Request,
  opts: { write?: boolean; action?: Action } = {}
) {
  const scope = await contactsActorScope(
    request.headers,
    opts.write ? 'tenant_data.write' : 'tenant_data.read'
  );
  if (!scope) throw new AppError('FORBIDDEN');
  if (opts.action && !can(scope.actor, opts.action, scope.ctx.tenantId))
    throw new AppError('FORBIDDEN');
  return scope;
}

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 100_000) throw new AppError('VALIDATION_FAILED');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError('VALIDATION_FAILED');
  }
}

export function idParam(value: string): string {
  const r = uuidSchema.safeParse(value);
  if (!r.success) throw new AppError('NOT_FOUND');
  return r.data;
}

/** Per-IP limit for the public pages. The token is never part of the subject, so guessing is limited too. */
export async function limitPublic(request: Request, rule: RateLimitRule) {
  const hit = await consumeRateLimit(getDb(), rule, clientIp(request));
  if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
}

export const noStore = { 'Cache-Control': 'no-store' } as const;
