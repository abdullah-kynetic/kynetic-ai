// Redaction for run-step payloads (SPEC-COMP rule 5 and 6). Keys that look like secrets are masked,
// and any value that looks like one of our keys is masked wherever it appears.
const SECRET_KEY =
  /token|secret|authorization|api[-_]?key|password|passwd|cookie|header|credential/i;
const SECRET_VALUE = /\b(ck_|sk_|rk_|pk_|xox[abp]-|ghp_|Bearer\s)[A-Za-z0-9._-]{6,}/g;

export const REDACTED = '[redacted]';

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 8) return REDACTED;
  if (typeof value === 'string') return value.replace(SECRET_VALUE, REDACTED);
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}
