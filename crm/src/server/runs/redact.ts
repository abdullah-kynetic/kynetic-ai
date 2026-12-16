// SPEC-O1 redact(): pure and deterministic. Returns a JSON-safe copy with secrets removed and PII
// masked. Message and email bodies are replaced by their length.

const SECRET_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-twilio-signature',
  'api_key',
  'apikey',
  'secret',
  'password',
  'token',
  'auth_token',
  'authtoken',
  'access_token',
  'refresh_token',
  'client_secret',
  'ciphertext',
  'nonce',
  'ein',
  'ssn',
  'card',
  'cvc',
  'cvv'
]);
const BODY_KEYS = new Set(['body', 'text', 'html', 'message', 'transcript']);
const MAX_BYTES = 8192;

function luhn(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function redactString(input: string): string {
  let s = input;
  s = s.replace(/\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '[redacted]');
  s = s.replace(/\b(AC|SK)([0-9a-f]{32})\b/gi, (_m, p: string, h: string) => `${p}…${h.slice(-4)}`);
  s = s.replace(/\b[0-9a-f]{32}\b/gi, (m) => `…${m.slice(-4)}`);
  s = s.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (m) => {
    const d = m.replace(/\D/g, '');
    return d.length >= 13 && d.length <= 19 && luhn(d) ? '[card]' : m;
  });
  s = s.replace(
    /https?:\/\/[^\s"']*(?:recording|storage|\.r2\.|amazonaws|twilio\.com\/[^\s"']*Recordings)[^\s"']*/gi,
    (m) => {
      try {
        return `${new URL(m).origin}/…`;
      } catch {
        return '[url]';
      }
    }
  );
  s = s.replace(/\+(\d{1,3})\d{5,12}(\d{2})\b/g, '+$1…$2');
  s = s.replace(/\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, '$1***@$2');
  return s;
}

function walk(v: unknown, depth: number): unknown {
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return redactString(v);
  if (typeof v === 'bigint') return v.toString();
  if (depth > 8) return '[depth]';
  if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const key = k.toLowerCase();
      if (SECRET_KEYS.has(key)) out[k] = '[redacted]';
      else if (BODY_KEYS.has(key) && typeof val === 'string') out[k] = { length: val.length };
      else out[k] = walk(val, depth + 1);
    }
    return out;
  }
  return undefined;
}

export function redact(value: unknown): unknown {
  try {
    const out = walk(value, 0);
    if (out === undefined) return null;
    const bytes = Buffer.byteLength(JSON.stringify(out));
    if (bytes > MAX_BYTES) return { _truncated: true, _bytes: bytes };
    return out;
  } catch {
    return '[unserialisable]';
  }
}

export function redactError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return redactString(msg).slice(0, 500);
}
