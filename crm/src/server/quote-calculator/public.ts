import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { getEnv } from '../env';
import { withSystem } from '../tenancy';
import { calculatorConfigSchema, type CalculatorConfig } from './config';

// SPEC-S4-A5 public side. Browsers reach calculator settings only through public_quote_calculator().

export type PublicCalculator = {
  tenantId: string;
  tenantName: string;
  brandColor: string | null;
  calculatorId: string;
  slug: string;
  name: string;
  config: CalculatorConfig;
  disclaimer: string;
  successMessage: string;
  allowedEmbedOrigins: string[];
};

type Row = {
  tenant_id: string;
  tenant_name: string;
  brand_color: string | null;
  calculator_id: string;
  slug: string;
  name: string;
  config: unknown;
  disclaimer: string;
  success_message: string;
  allowed_embed_origins: string[];
};

export function quoteCalculatorPublicEnabled(): boolean {
  return getEnv().QUOTE_CALCULATOR_PUBLIC_ENABLED === true;
}

/** Null for unknown, draft, archived, suspended or module-off calculators, so callers cannot tell them apart. */
export async function loadPublicCalculator(
  by: { tenantSlug: string; slug: string },
  opts: { db?: Db } = {}
): Promise<PublicCalculator | null> {
  const rows = (await withSystem(
    (tx) => tx.execute(sql`select * from public_quote_calculator(${by.tenantSlug}, ${by.slug})`),
    opts
  )) as unknown as Row[];
  const r = rows[0];
  if (!r) return null;
  const config = calculatorConfigSchema.safeParse(r.config);
  if (!config.success) return null;
  return {
    tenantId: r.tenant_id,
    tenantName: r.tenant_name,
    brandColor: r.brand_color,
    calculatorId: r.calculator_id,
    slug: r.slug,
    name: r.name,
    config: config.data,
    disclaimer: r.disclaimer,
    successMessage: r.success_message,
    allowedEmbedOrigins: r.allowed_embed_origins
  };
}

// The `_t` token proves when the page was loaded (fill-time check) without a database row.
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const mac = (id: string, ms: number) =>
  createHmac('sha256', getEnv().BETTER_AUTH_SECRET)
    .update(`quote-calc-render:${id}:${ms}`)
    .digest('base64url');

export function issueCalcToken(calculatorId: string, now: Date = new Date()): string {
  return `${now.getTime()}.${mac(calculatorId, now.getTime())}`;
}

/** Page-load time, or null for a forged, malformed or expired token. */
export function readCalcToken(id: string, token: string | undefined, now: Date): Date | null {
  const [ms, sig] = (token ?? '').split('.');
  const t = Number(ms);
  if (!sig || !Number.isFinite(t)) return null;
  const want = Buffer.from(mac(id, t));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (now.getTime() - t > TOKEN_TTL_MS || t > now.getTime() + 60_000) return null;
  return new Date(t);
}
