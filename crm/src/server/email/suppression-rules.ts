// SPEC-6-04: suppression precedence and bounce classification. Pure functions, no database.

export type SuppressionScope = 'all' | 'marketing';
export type SuppressionReason = 'bounced' | 'complained' | 'unsubscribed' | 'manual' | 'invalid';
export type EmailStream = 'system' | 'marketing';
export type SuppressionRow = {
  scope: SuppressionScope;
  reason: SuppressionReason;
};

/**
 * The row to store when `incoming` meets an existing row for the same tenant and address.
 * `all` beats `marketing`; `complained` beats everything; a marketing unsubscribe never downgrades `all`.
 */
export function mergeSuppression(
  existing: SuppressionRow | null,
  incoming: SuppressionRow
): SuppressionRow {
  if (!existing) return incoming;
  if (existing.reason === 'complained') return existing;
  if (incoming.reason === 'complained') return { scope: 'all', reason: 'complained' };
  const scope: SuppressionScope =
    existing.scope === 'all' || incoming.scope === 'all' ? 'all' : 'marketing';
  if (existing.scope === 'all' && incoming.scope === 'marketing') return existing;
  return { scope, reason: incoming.reason };
}

/** The system stream ignores marketing-scope rows; the marketing stream honours every row. */
export function blocksStream(row: SuppressionRow | null, stream: EmailStream): boolean {
  if (!row) return false;
  return row.scope === 'all' || stream === 'marketing';
}

/** Resend `bounce.type`: Permanent is hard; Temporary, any other value or a missing type is soft. */
export function classifyBounce(type: string | null | undefined): 'hard' | 'soft' {
  return type === 'Permanent' ? 'hard' : 'soft';
}

export const SOFT_BOUNCE_LIMIT = 3;
export const SOFT_BOUNCE_WINDOW_DAYS = 30;

/** True when the soft bounces inside the window reach the limit (the new one included). */
export function softBouncesPromote(occurredAt: Date[], now: Date): boolean {
  const cutoff = now.getTime() - SOFT_BOUNCE_WINDOW_DAYS * 86_400_000;
  return occurredAt.filter((d) => d.getTime() >= cutoff).length >= SOFT_BOUNCE_LIMIT;
}

/** a***@d***.com, for logs and public pages. Never log a full address. */
export function maskAddress(address: string): string {
  const [local = '', domain = ''] = address.trim().toLowerCase().split('@');
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${local.slice(0, 1)}***@${host.slice(0, 1)}***${tld}`;
}
