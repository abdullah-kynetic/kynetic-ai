// P0-03 structural guards. Pure functions over a directory or a value, so each one can be run on
// the real tree (must pass) and on a planted fixture (must fail). See docs/saas/TEST-STRATEGY.md section 4.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export function walk(dir: string, ext = ['.ts', '.tsx']): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p, ext));
    else if (ext.some((e) => p.endsWith(e)) && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

export type Finding = { file: string; detail: string };

/** Files that may call a provider send method without `checkOutbound`, each with the reason. */
export const SEND_ALLOWLIST: Record<string, string> = {
  'admin/alex-config.ts': 'staff-triggered test call to the staff member own phone',
  'admin/onboarding.ts': 'system email: invite to a new portal user',
  'admin/alerts.ts': 'system email: staff failure alerts',
  'notifications/email.ts': 'system email: in-app notification mirrored to staff',
  'email/wire.ts': 'system email: auth and portal mail',
  'email/templates.ts': 'system email: editor test send, only to the signed-in user own address',
  'reports/ready-email.ts': 'system email to the client account holder',
  'reports/weekly-email.ts': 'system email to the client account holder, gated by flags'
};

const SEND_CALL =
  /\b(?:provider|sms|email|voice|deps\.(?:provider|email|sms))\.(?:send|startOutboundCall|placeTestCall)\s*\(/;

/** Gate bypass: a provider send outside `outbound/` and `adapters/` in a file with no `checkOutbound`. */
export function gateBypass(
  srcServerDir: string,
  allow: Record<string, string> = SEND_ALLOWLIST
): Finding[] {
  const found: Finding[] = [];
  for (const f of walk(srcServerDir)) {
    const rel = relative(srcServerDir, f).replaceAll('\\', '/');
    if (rel.startsWith('outbound/') || rel.startsWith('adapters/')) continue;
    const text = readFileSync(f, 'utf8');
    if (!SEND_CALL.test(text) || text.includes('checkOutbound') || rel in allow) continue;
    found.push({ file: rel, detail: 'provider send without checkOutbound' });
  }
  return found;
}

/** Allowlist entries that no longer match anything must be removed, so the list cannot rot. */
export function staleAllowlist(srcServerDir: string, allow = SEND_ALLOWLIST): string[] {
  return Object.keys(allow).filter((rel) => {
    try {
      return !SEND_CALL.test(readFileSync(join(srcServerDir, rel), 'utf8'));
    } catch {
      return true;
    }
  });
}

/** Unregistered queue: a literal queue name passed to `enqueue(` that is not declared in `QUEUES`. */
export function unregisteredQueues(srcDir: string, registered: string[]): Finding[] {
  const found: Finding[] = [];
  const re = /\benqueue\(\s*['"]([^'"]+)['"]/g;
  for (const f of walk(srcDir)) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(re)) {
      if (!registered.includes(m[1])) {
        found.push({
          file: relative(srcDir, f),
          detail: `queue ${m[1]} is not in QUEUES`
        });
      }
    }
  }
  return found;
}

/** Flag default: any outbound or *_ENABLED setting whose default is on. */
export function flagDefaultsOn(defaults: Record<string, unknown>): string[] {
  return Object.entries(defaults)
    .filter(([k, v]) => /(_ENABLED$|^OUTBOUND)/.test(k) && v === true)
    .map(([k]) => k);
}

const PII_FIELD = /^(email|phone|name|firstName|lastName|body|address|e164)$/i;

/** PII in payload: a `type XxxJob = { ... }` that has a field named like personal data. */
export function piiInPayloads(srcDir: string): Finding[] {
  const found: Finding[] = [];
  const re = /type\s+(\w+(?:Job|Payload))\s*=\s*\{([^}]*)\}/g;
  for (const f of walk(srcDir)) {
    for (const m of readFileSync(f, 'utf8').matchAll(re)) {
      for (const field of m[2].matchAll(/(?:^|[;,\n])\s*(\w+)\??\s*:/g)) {
        if (PII_FIELD.test(field[1])) {
          found.push({
            file: relative(srcDir, f),
            detail: `${m[1]}.${field[1]}`
          });
        }
      }
    }
  }
  return found;
}

export const SECRET_PATTERNS: [string, RegExp][] = [
  ['aws key', /AKIA[0-9A-Z]{16}/],
  ['stripe live key', /sk_live_[0-9a-zA-Z]{10,}/],
  ['anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['github token', /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['slack token', /xox[bp]-[0-9A-Za-z-]{20,}/],
  ['twilio sid', /\b(?:AC|SK)[0-9a-f]{32}\b/]
];

/** Secret in repo: pattern scan. A line containing EXAMPLE is documentation, not a secret. */
export function secretScan(files: { path: string; text: string }[]): Finding[] {
  const found: Finding[] = [];
  for (const { path, text } of files) {
    for (const line of text.split('\n')) {
      if (line.includes('EXAMPLE')) continue;
      for (const [name, re] of SECRET_PATTERNS) {
        if (re.test(line)) found.push({ file: path, detail: name });
      }
    }
  }
  return found;
}

/** Isolation coverage: every tenant table must be named in the isolation test source. */
export function missingIsolation(tenantTables: string[], isolationTestText: string): string[] {
  return tenantTables.filter((t) => !isolationTestText.includes(t));
}
