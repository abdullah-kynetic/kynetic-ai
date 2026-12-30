import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@/server/auth/permissions';
import { canImportAnyEntity, canImportContacts } from '@/server/imports/access';
import { IMPORT_MAX_ROWS, parseImportCsv } from '@/server/imports/csv';
import { previewContacts } from '@/server/imports/dry-run';
import { importSelfScope } from '@/server/imports/scope';
import { blockNetwork } from '../helpers/no-network';

// KOS-173: offline tests for the pure import modules. Synthetic data only, no network.

vi.mock('@/server/auth', () => ({ requireUser: vi.fn() }));
vi.mock('@/server/shell', () => ({ loadShellContext: vi.fn() }));
vi.mock('@/server/auth/actor', () => ({ resolveActor: vi.fn() }));

import { requireUser } from '@/server/auth';
import { resolveActor } from '@/server/auth/actor';
import { loadShellContext } from '@/server/shell';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const member = (tenantId: string, role: 'owner' | 'staff'): Actor => ({
  userId: 'u1',
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null
});
const kynetic = (role: 'admin' | 'va'): Actor => ({
  userId: 'k1',
  kyneticRole: role,
  membership: null,
  viewAs: null
});
const none: Actor = {
  userId: 'x',
  kyneticRole: null,
  membership: null,
  viewAs: null
};
const bytes = (t: string) => new TextEncoder().encode(t);

let net: ReturnType<typeof blockNetwork>;
beforeAll(() => {
  net = blockNetwork();
});
afterAll(() => {
  expect(net.calls).toEqual([]);
  net.restore();
});

describe('network guard', () => {
  it('fails an unmocked fetch', async () => {
    await expect(async () => fetch('https://example.test/')).rejects.toThrow(/blocked/);
    net.calls.length = 0; // this call was the point of the test
  });
});

describe('access.ts', () => {
  it('lets a client owner import contacts for their own tenant only', () => {
    expect(canImportContacts(member(A, 'owner'), A)).toBe(true);
    expect(canImportContacts(member(A, 'owner'), B)).toBe(false);
    expect(canImportAnyEntity(member(A, 'owner'), A)).toBe(false);
  });
  it('denies client staff, VAs and anonymous callers', () => {
    expect(canImportContacts(member(A, 'staff'), A)).toBe(false);
    expect(canImportContacts(kynetic('va'), A)).toBe(false);
    expect(canImportContacts(none, A)).toBe(false);
    expect(canImportAnyEntity(none, A)).toBe(false);
  });
  it('lets a Kynetic admin import every entity for any tenant', () => {
    expect(canImportContacts(kynetic('admin'), A)).toBe(true);
    expect(canImportContacts(kynetic('admin'), B)).toBe(true);
    expect(canImportAnyEntity(kynetic('admin'), A)).toBe(true);
  });
  it('denies a view-as admin without write mode and a member of another tenant', () => {
    const viewOnly: Actor = {
      ...kynetic('admin'),
      viewAs: { tenantId: A, write: false }
    };
    expect(canImportContacts(viewOnly, A)).toBe(false);
    expect(canImportContacts(member(B, 'owner'), A)).toBe(false);
  });
});

describe('csv.ts', () => {
  it('parses plain rows, CRLF, a BOM and a missing final newline', () => {
    expect(parseImportCsv(bytes('\uFEFFa,b\r\n1,2'))).toEqual([
      ['a', 'b'],
      ['1', '2']
    ]);
  });
  it('keeps empty cells and parses quoted commas, quotes and newlines', () => {
    expect(parseImportCsv(bytes('a,b,c\n,"x,y","say ""hi"""\n'))).toEqual([
      ['a', 'b', 'c'],
      ['', 'x,y', 'say "hi"']
    ]);
  });
  it('does not evaluate formula-looking cells', () => {
    expect(parseImportCsv(bytes('a\n=1+1\n'))[1]).toEqual(['=1+1']);
  });
  it('rejects invalid UTF-8, stray quotes and text after a closing quote', () => {
    expect(() => parseImportCsv(new Uint8Array([0xff, 0xfe, 0x41]))).toThrow();
    expect(() => parseImportCsv(bytes('a\nab"c\n'))).toThrow('invalid_csv');
    expect(() => parseImportCsv(bytes('a\n"x"y\n'))).toThrow('invalid_csv');
    expect(() => parseImportCsv(bytes('a\n"open'))).toThrow('invalid_csv');
  });
  it('allows exactly the row limit and rejects one more', () => {
    const ok = parseImportCsv(bytes(`a\n${'x\n'.repeat(IMPORT_MAX_ROWS)}`));
    expect(ok.length).toBe(IMPORT_MAX_ROWS + 1);
    expect(() => parseImportCsv(bytes(`a\n${'x\n'.repeat(IMPORT_MAX_ROWS + 1)}`))).toThrow(
      'too_many_rows'
    );
  });
  it('returns no rows for an empty file', () => {
    expect(parseImportCsv(bytes(''))).toEqual([]);
  });
});

describe('dry-run.ts previewContacts', () => {
  const rows = [
    ['first', 'phone', 'email'],
    ['Valid', '415-555-0101', 'valid@example.test'],
    ['Invalid', 'not-a-phone', '']
  ];
  const mapping = { firstName: 'first', phone: 'phone', email: 'email' };

  it('reports one valid and one invalid row, and changes none of its inputs', () => {
    const copy = structuredClone(rows);
    const existing = { phones: [] as string[], emails: [] as string[] };
    const report = previewContacts(rows, mapping, existing);
    expect(report).toMatchObject({ total: 2, ok: 1, failed: 1, duplicates: 0 });
    expect(report.issues).toEqual([expect.objectContaining({ row: 3 })]);
    expect(rows).toEqual(copy);
    expect(existing).toEqual({ phones: [], emails: [] });
  });
  it('flags a repeated row inside the file as a duplicate', () => {
    const report = previewContacts([rows[0]!, rows[1]!, rows[1]!], mapping);
    expect(report).toMatchObject({ ok: 1, duplicates: 1, failed: 0 });
  });
  it('flags rows that match existing contacts by phone format or email case', () => {
    const report = previewContacts(rows.slice(0, 2), mapping, {
      phones: [],
      emails: ['VALID@example.test']
    });
    expect(report.duplicates).toBe(1);
  });
  it('fails a row with neither phone nor email, and a formula-blocked row', () => {
    const report = previewContacts(
      [
        ['first', 'phone'],
        ['NoContact', ''],
        ['Blocked', '415-555-0102']
      ],
      { firstName: 'first', phone: 'phone' },
      undefined,
      new Map([[3, 'formula_blocked']])
    );
    expect(report).toMatchObject({ total: 2, ok: 0, failed: 2 });
    expect(report.issues.map((i) => i.row)).toEqual([2, 3]);
  });
  it('caps the issue list at 200 while still counting every failure', () => {
    const many = [['phone'], ...Array.from({ length: 250 }, () => ['bad'])];
    const report = previewContacts(many, { phone: 'phone' });
    expect(report.failed).toBe(250);
    expect(report.issues).toHaveLength(200);
  });
  it('handles a header-only file', () => {
    expect(previewContacts([['phone']], { phone: 'phone' })).toEqual({
      total: 0,
      ok: 0,
      failed: 0,
      duplicates: 0,
      issues: []
    });
  });
});

describe('scope.ts importSelfScope', () => {
  const headers = new Headers({ cookie: `tenant_id=${A}` });
  beforeEach(() => {
    vi.mocked(requireUser).mockReset();
    vi.mocked(loadShellContext).mockReset();
    vi.mocked(resolveActor).mockReset();
    vi.mocked(requireUser).mockResolvedValue({
      id: 'u1',
      kyneticRole: null
    } as never);
  });

  it('returns the tenant context from the cookie-backed shell, not from the body', async () => {
    vi.mocked(loadShellContext).mockResolvedValue({
      tenant: { id: A },
      role: 'owner'
    } as never);
    vi.mocked(resolveActor).mockResolvedValue(member(A, 'owner'));
    const scope = await importSelfScope(headers);
    expect(loadShellContext).toHaveBeenCalledWith(headers, A);
    expect(scope?.ctx).toEqual({ tenantId: A, userId: 'u1', role: 'owner' });
  });
  it('returns null with no tenant, and for staff or Kynetic callers', async () => {
    vi.mocked(loadShellContext).mockResolvedValue(null as never);
    expect(await importSelfScope(headers)).toBeNull();
    vi.mocked(loadShellContext).mockResolvedValue({
      tenant: { id: A },
      role: 'staff'
    } as never);
    vi.mocked(resolveActor).mockResolvedValue(member(A, 'staff'));
    expect(await importSelfScope(headers)).toBeNull();
    vi.mocked(resolveActor).mockResolvedValue(kynetic('admin'));
    expect(await importSelfScope(headers)).toBeNull();
  });
  it('returns null when the actor belongs to a different tenant than the cookie', async () => {
    vi.mocked(loadShellContext).mockResolvedValue({
      tenant: { id: A },
      role: 'owner'
    } as never);
    vi.mocked(resolveActor).mockResolvedValue(member(B, 'owner'));
    expect(await importSelfScope(headers)).toBeNull();
  });
  it('propagates an unauthenticated rejection', async () => {
    vi.mocked(requireUser).mockRejectedValue(new Error('UNAUTHENTICATED'));
    await expect(importSelfScope(headers)).rejects.toThrow('UNAUTHENTICATED');
  });
});
