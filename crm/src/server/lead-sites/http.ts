import { getDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { AppError, errorResponse, RateLimitedError } from '../errors';
import { ingestLead } from '../leads/intake';
import { consumeRateLimit, type RateLimitRule } from '../security/rate-limit';
import { clientIp } from '../security/with-api';
import { withTenant } from '../tenancy';
import { leadSites } from '../db/schema';
import { eq } from 'drizzle-orm';
import { ProviderError } from '../adapters/errors';
import { parseLeadSiteCall } from './calls';
import { SITE_FORM_MAX_BYTES, siteFormToLead } from './intake';
import { recordTrackingCall, tenantForTrackingNumber } from './service';

// The two public endpoints of a lead site. Both are off unless LEAD_SITE_INTAKE_ENABLED is true and answer
// 503 while off. Both live under /api/hooks/ (the portal's machine paths), so the proxy does not apply the
// same-origin rule that would block a static site; the form checks the site's own origin list instead.
//
//   POST /api/hooks/lead-site/form/<tenantId>   the site's request form (JSON)
//   POST /api/hooks/lead-site/call              a tracking-number call event (stub provider only)

export const FORM_IP_RULE: RateLimitRule = {
  name: 'lead_site_form_ip',
  limit: 20,
  windowSeconds: 60
};
export const FORM_SITE_RULE: RateLimitRule = {
  name: 'lead_site_form_site',
  limit: 120,
  windowSeconds: 60
};
export const CALL_IP_RULE: RateLimitRule = {
  name: 'lead_site_call_ip',
  limit: 120,
  windowSeconds: 60
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const off = () =>
  Response.json(
    { ok: false, error: { code: 'UNAVAILABLE', message: 'Not available.' } },
    { status: 503 }
  );

function cors(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  };
}

async function readCapped(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  const text = await request.text();
  return text.length > max ? null : text;
}

async function allowedOriginsFor(tenantKey: string, db?: Db): Promise<string[] | null> {
  if (!UUID.test(tenantKey)) return null;
  const tenantId = tenantKey.toLowerCase();
  const rows = await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .select({ origins: leadSites.allowedOrigins })
        .from(leadSites)
        .where(eq(leadSites.tenantId, tenantId))
        .limit(1),
    { db }
  );
  return rows[0]?.origins ?? null;
}

/** Preflight for the form. An unknown site or origin gets no CORS headers, so the browser refuses. */
export async function handleFormPreflight(request: Request, tenantKey: string, db?: Db) {
  if (!getEnv().LEAD_SITE_INTAKE_ENABLED) return off();
  const origins = await allowedOriginsFor(tenantKey, db);
  return new Response(null, {
    status: 204,
    headers: cors(request.headers.get('origin'), origins ?? [])
  });
}

export async function handleSiteForm(
  request: Request,
  tenantKey: string,
  deps: { db?: Db; now?: Date } = {}
): Promise<Response> {
  if (!getEnv().LEAD_SITE_INTAKE_ENABLED) return off();
  try {
    const db = deps.db ?? getDb();
    const now = deps.now ?? new Date();
    const ip = await consumeRateLimit(db, FORM_IP_RULE, clientIp(request), now);
    if (!ip.allowed) throw new RateLimitedError(ip.retryAfterSeconds);
    const origins = await allowedOriginsFor(tenantKey, db);
    // One answer for an unknown site and a foreign origin, so the endpoint does not list sites.
    const origin = request.headers.get('origin');
    if (!origins || !origin || !origins.includes(origin)) throw new AppError('NOT_FOUND');
    const headers = cors(origin, origins);
    const tenantId = tenantKey.toLowerCase();
    const site = await withTenant(
      { tenantId, role: 'system' },
      (tx) => tx.select().from(leadSites).where(eq(leadSites.tenantId, tenantId)).limit(1),
      { db }
    );
    const row = site[0];
    if (!row) throw new AppError('NOT_FOUND');
    const per = await consumeRateLimit(db, FORM_SITE_RULE, tenantId, now);
    if (!per.allowed) throw new RateLimitedError(per.retryAfterSeconds);

    const raw = await readCapped(request, SITE_FORM_MAX_BYTES);
    if (raw === null) throw new AppError('VALIDATION_FAILED');
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new AppError('VALIDATION_FAILED', { fieldErrors: { '': ['invalid_json'] } });
    }
    const r = siteFormToLead(
      json,
      { tenantId, serviceLabel: row.serviceLabel, town: row.town, state: row.stateCode },
      now
    );
    if (!r.ok && r.reason === 'honeypot')
      return Response.json({ ok: true }, { status: 200, headers });
    if (!r.ok) throw new AppError('VALIDATION_FAILED', { fieldErrors: { form: [r.reason] } });
    await ingestLead(tenantId, r.lead, { db });
    return Response.json({ ok: true }, { status: 200, headers });
  } catch (e) {
    return errorResponse(e);
  }
}

/** A tracking-number call event. Stub signature only: with PROVIDER_MODE=live this answers 501. */
export async function handleTrackingCall(
  request: Request,
  deps: { db?: Db } = {}
): Promise<Response> {
  const env = getEnv();
  if (!env.LEAD_SITE_INTAKE_ENABLED) return off();
  try {
    const db = deps.db ?? getDb();
    const ip = await consumeRateLimit(db, CALL_IP_RULE, clientIp(request));
    if (!ip.allowed) throw new RateLimitedError(ip.retryAfterSeconds);
    if (env.PROVIDER_MODE !== 'stub')
      return Response.json(
        {
          ok: false,
          error: { code: 'NOT_IMPLEMENTED', message: 'No real call provider is connected.' }
        },
        { status: 501 }
      );
    const raw = await readCapped(request, SITE_FORM_MAX_BYTES);
    if (raw === null) throw new AppError('VALIDATION_FAILED');
    let ev;
    try {
      ev = parseLeadSiteCall(Object.fromEntries(request.headers), raw);
    } catch (e) {
      if (e instanceof ProviderError)
        throw new AppError(e.code === 'bad_signature' ? 'UNAUTHENTICATED' : 'VALIDATION_FAILED');
      throw e;
    }
    const tenantId = await tenantForTrackingNumber(ev.trackingE164, db);
    if (!tenantId) throw new AppError('NOT_FOUND');
    const out = await recordTrackingCall(tenantId, ev, { db });
    return Response.json({ ok: true, data: { status: out.status, duplicate: out.duplicate } });
  } catch (e) {
    return errorResponse(e);
  }
}
