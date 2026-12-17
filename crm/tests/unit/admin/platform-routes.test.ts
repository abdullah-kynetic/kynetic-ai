import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  viewAs: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  report: vi.fn(),
  csv: vi.fn()
}));
vi.mock('@/server/env', () => ({
  getEnv: () => ({ APP_BASE_URL: 'https://portal.kyneticai.com', NODE_ENV: 'test' })
}));
vi.mock('@/server/admin', () => ({ decideAdminAccess: mocks.access }));
vi.mock('@/app/admin/view-as-guard', () => ({ isViewingAs: mocks.viewAs }));
vi.mock('@/server/platform', async (load) => ({
  ...(await load<typeof import('@/server/platform')>()),
  listPlatformTenants: mocks.list,
  getPlatformTenant: mocks.detail,
  storageReport: mocks.report,
  exportStorageCsv: mocks.csv
}));
import { GET as listRoute } from '@/app/api/admin/platform/tenants/route';
import { GET as detailRoute } from '@/app/api/admin/platform/tenants/[tenantId]/route';
import { GET as storageRoute } from '@/app/api/admin/platform/storage/route';
import { GET as exportRoute } from '@/app/api/admin/platform/storage/export/route';

const TENANT = '11111111-1111-4111-8111-111111111111';
const req = (path: string) => new Request(`https://portal.kyneticai.com${path}`);
const routes = [
  () => listRoute(req('/api/admin/platform/tenants'), { params: Promise.resolve({}) }),
  () =>
    detailRoute(req(`/api/admin/platform/tenants/${TENANT}`), {
      params: Promise.resolve({ tenantId: TENANT })
    }),
  () => storageRoute(req('/api/admin/platform/storage'), { params: Promise.resolve({}) }),
  () => exportRoute(req('/api/admin/platform/storage/export'), { params: Promise.resolve({}) })
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.viewAs.mockResolvedValue(false);
  mocks.list.mockResolvedValue([]);
  mocks.detail.mockResolvedValue({ tenantId: TENANT });
  mocks.report.mockResolvedValue({ asOf: null, enabled: false, rows: [] });
  mocks.csv.mockResolvedValue('tenant_name\n');
});

describe('platform admin routes (SPEC-7-08 section 4)', () => {
  it('SPEC-7-08-I3 a non-staff user and a client user get 403 and no data on every route', async () => {
    for (const access of [{ kind: 'sign_in' }, { kind: 'forbidden' }, { kind: 'second_factor' }]) {
      mocks.access.mockResolvedValue(access);
      for (const call of routes) expect((await call()).status).toBe(403);
    }
    mocks.access.mockResolvedValue({ kind: 'ok', role: 'admin', user: { id: 'synthetic-admin' } });
    mocks.viewAs.mockResolvedValue(true);
    for (const call of routes) expect((await call()).status).toBe(403);
    for (const fn of [mocks.list, mocks.detail, mocks.report, mocks.csv])
      expect(fn).not.toHaveBeenCalled();
  });

  it('lets admin and VA staff read every route', async () => {
    for (const role of ['admin', 'va'] as const) {
      mocks.access.mockResolvedValue({ kind: 'ok', role, user: { id: `synthetic-${role}` } });
      for (const call of routes) expect((await call()).status).toBe(200);
    }
    const res = await routes[3]!();
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(
      (
        await listRoute(req('/api/admin/platform/tenants?health=purple'), {
          params: Promise.resolve({})
        })
      ).status
    ).toBe(400);
  });
});
