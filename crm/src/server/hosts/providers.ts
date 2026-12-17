import { promises as dnsPromises } from 'node:dns';
import { isIP } from 'node:net';
import tls from 'node:tls';
import { getEnv } from '../env';

// SPEC-7-05 section 9. DNS and TLS are infrastructure "providers" behind two small adapters, so every
// test runs against an in-memory stub. The real adapters are only chosen in live provider mode with
// CUSTOM_DOMAINS_ENABLED on, and the jobs that call them no-op while the flag is off.

export type DnsErrorCode = 'DNS_TIMEOUT' | 'DNS_ERROR';
export class DnsLookupError extends Error {
  constructor(readonly code: DnsErrorCode) {
    super(code);
    this.name = 'DnsLookupError';
  }
}

export type CaaRecord = { tag: string; value: string };

/** Every lookup returns [] when the name or record type does not exist (NXDOMAIN, NODATA). */
export interface DnsResolver {
  txt(name: string): Promise<string[]>;
  cname(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
  caa(name: string): Promise<CaaRecord[]>;
}

export type TlsErrorCode = 'TLS_HANDSHAKE_FAILED' | 'TLS_WRONG_CERT' | 'TLS_EXPIRED';
export type TlsResult =
  | { ok: true; subjectNames: string[]; validTo: Date }
  | { ok: false; code: 'TLS_HANDSHAKE_FAILED' };

export interface TlsProbe {
  /** Opens one TLS connection to `address` on 443 with SNI `hostname` and reads the peer certificate. */
  handshake(hostname: string, address: string): Promise<TlsResult>;
}

// ---- stub adapters (tests and stub provider mode) ----

type StubRecords = {
  txt?: string[];
  cname?: string[];
  a?: string[];
  aaaa?: string[];
  caa?: CaaRecord[];
  /** Makes every lookup of this name fail like a resolver timeout. */
  timeout?: boolean;
};

export class StubDnsResolver implements DnsResolver {
  readonly records = new Map<string, StubRecords>();
  set(name: string, r: StubRecords): this {
    this.records.set(name.toLowerCase(), { ...this.records.get(name.toLowerCase()), ...r });
    return this;
  }
  clear(): void {
    this.records.clear();
  }
  private get<K extends keyof StubRecords>(name: string, k: K): NonNullable<StubRecords[K]> {
    const r = this.records.get(name.toLowerCase());
    if (r?.timeout) throw new DnsLookupError('DNS_TIMEOUT');
    return (r?.[k] ?? []) as NonNullable<StubRecords[K]>;
  }
  txt = async (n: string) => this.get(n, 'txt');
  cname = async (n: string) => this.get(n, 'cname');
  a = async (n: string) => this.get(n, 'a');
  aaaa = async (n: string) => this.get(n, 'aaaa');
  caa = async (n: string) => this.get(n, 'caa');
}

export class StubTlsProbe implements TlsProbe {
  /** hostname to the certificate it serves; a missing name fails the handshake. */
  readonly certs = new Map<string, { subjectNames: string[]; validTo: Date }>();
  async handshake(hostname: string): Promise<TlsResult> {
    const c = this.certs.get(hostname);
    return c ? { ok: true, ...c } : { ok: false, code: 'TLS_HANDSHAKE_FAILED' };
  }
}

/** One shared stub per process, so stub provider mode and tests see the same records. */
export const stubDns = new StubDnsResolver();
export const stubTls = new StubTlsProbe();

// ---- real adapters ----

const RESOLVERS = ['1.1.1.1', '8.8.8.8'];
const NOT_FOUND = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN', 'ENONAME']);

async function wrap<T>(fn: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (NOT_FOUND.has(code)) return empty;
    if (code === 'ETIMEOUT' || code === 'ECONNREFUSED') throw new DnsLookupError('DNS_TIMEOUT');
    throw new DnsLookupError('DNS_ERROR');
  }
}

function realResolver(): DnsResolver {
  const r = new dnsPromises.Resolver({ timeout: 3000, tries: 2 });
  r.setServers(RESOLVERS);
  return {
    txt: (n) => wrap(async () => (await r.resolveTxt(n)).map((parts) => parts.join('')), []),
    cname: (n) => wrap(() => r.resolveCname(n), []),
    a: (n) => wrap(() => r.resolve4(n), []),
    aaaa: (n) => wrap(() => r.resolve6(n), []),
    caa: (n) =>
      wrap(
        async () =>
          (await r.resolveCaa(n)).flatMap((c) =>
            c.issue !== undefined
              ? [{ tag: 'issue', value: c.issue }]
              : c.issuewild !== undefined
                ? [{ tag: 'issuewild', value: c.issuewild }]
                : []
          ),
        []
      )
  };
}

function realTlsProbe(): TlsProbe {
  return {
    handshake: (hostname, address) =>
      new Promise<TlsResult>((resolve) => {
        // SSRF rule (section 12): only port 443, only a public address we resolved ourselves.
        if (!isIP(address) || isPrivateAddress(address)) {
          resolve({ ok: false, code: 'TLS_HANDSHAKE_FAILED' });
          return;
        }
        const socket = tls.connect({
          host: address,
          port: 443,
          servername: hostname,
          rejectUnauthorized: false,
          timeout: 5000
        });
        const done = (r: TlsResult) => {
          socket.destroy();
          resolve(r);
        };
        socket.once('secureConnect', () => {
          const cert = socket.getPeerCertificate();
          if (!cert || !cert.valid_to) return done({ ok: false, code: 'TLS_HANDSHAKE_FAILED' });
          const alt = (cert.subjectaltname ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter((s) => s.startsWith('DNS:'))
            .map((s) => s.slice(4).toLowerCase());
          done({ ok: true, subjectNames: alt, validTo: new Date(cert.valid_to) });
        });
        socket.once('timeout', () => done({ ok: false, code: 'TLS_HANDSHAKE_FAILED' }));
        socket.once('error', () => done({ ok: false, code: 'TLS_HANDSHAKE_FAILED' }));
      })
  };
}

let real: { dns: DnsResolver; tls: TlsProbe } | null = null;

/** Stub unless the platform is in live provider mode with custom domains switched on. */
export function getHostProviders(): { dns: DnsResolver; tls: TlsProbe } {
  const env = getEnv();
  if (env.PROVIDER_MODE !== 'live' || !env.CUSTOM_DOMAINS_ENABLED)
    return { dns: stubDns, tls: stubTls };
  real ??= { dns: realResolver(), tls: realTlsProbe() };
  return real;
}

/** Loopback, private, link-local, carrier-grade NAT, unspecified and unique-local addresses (v4 and v6). */
export function isPrivateAddress(ip: string): boolean {
  const a = ip.trim().toLowerCase();
  const v = isIP(a);
  if (v === 4) {
    const [p, q] = a.split('.').map(Number) as [number, number];
    return (
      p === 0 ||
      p === 10 ||
      p === 127 ||
      (p === 100 && q >= 64 && q <= 127) ||
      (p === 169 && q === 254) ||
      (p === 172 && q >= 16 && q <= 31) ||
      (p === 192 && q === 168) ||
      p >= 224
    );
  }
  if (v === 6) {
    if (a === '::' || a === '::1') return true;
    if (a.startsWith('::ffff:')) return isPrivateAddress(a.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(a);
  }
  return true; // not an address at all: never treat it as public
}
