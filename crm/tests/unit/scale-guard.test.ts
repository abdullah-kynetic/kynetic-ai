import { describe, expect, it } from 'vitest';
import { checkScaleGuard, parseAllowedHosts } from '@/server/platform/scale-guard';

const base = {
  SCALE_TEST_ALLOWED_HOSTS: 'staging-db.internal, localhost',
  PROVIDER_MODE: 'stub',
  OUTBOUND_ENABLED: 'false',
  DATABASE_URL: 'postgres://app:pw@staging-db.internal:5432/kynetic',
  DATABASE_URL_WORKER: 'postgres://worker:pw@staging-db.internal:5432/kynetic',
  DATABASE_URL_SEED: 'postgres://owner:pw@staging-db.internal:5432/kynetic'
};

describe('scale test guard', () => {
  it('SPEC-7-10-A1: refuses when the host is not allow-listed, providers are not stubs or outbound is on', () => {
    expect(checkScaleGuard(base)).toEqual({
      ok: true,
      hosts: ['staging-db.internal'],
      environment: 'staging'
    });

    // Empty or missing allow-list refuses.
    expect(checkScaleGuard({ ...base, SCALE_TEST_ALLOWED_HOSTS: '' })).toMatchObject({
      ok: false,
      reason: 'NO_ALLOW_LIST'
    });
    expect(checkScaleGuard({ ...base, SCALE_TEST_ALLOWED_HOSTS: undefined })).toMatchObject({
      ok: false,
      reason: 'NO_ALLOW_LIST'
    });

    // Any one URL on another host refuses, including the seed URL.
    expect(
      checkScaleGuard({
        ...base,
        DATABASE_URL_SEED: 'postgres://o:p@db.kyneticai.com:5432/kynetic'
      })
    ).toMatchObject({ ok: false, reason: 'HOST_NOT_ALLOWED' });
    expect(
      checkScaleGuard({ ...base, DATABASE_URL: 'postgres://o:p@staging-db.internal.evil.test/k' })
    ).toMatchObject({ ok: false, reason: 'HOST_NOT_ALLOWED' });
    expect(checkScaleGuard({ ...base, DATABASE_URL: 'not a url' })).toMatchObject({
      ok: false,
      reason: 'BAD_DATABASE_URL'
    });
    expect(
      checkScaleGuard({
        ...base,
        DATABASE_URL: undefined,
        DATABASE_URL_WORKER: undefined,
        DATABASE_URL_SEED: undefined
      })
    ).toMatchObject({ ok: false, reason: 'NO_DATABASE_URL' });

    // Providers must be stubs.
    for (const mode of ['live', 'LIVE', '', undefined])
      expect(checkScaleGuard({ ...base, PROVIDER_MODE: mode })).toMatchObject({
        ok: false,
        reason: 'PROVIDER_NOT_STUB'
      });

    // Outbound must be explicitly false; missing counts as on.
    for (const outbound of ['true', '1', 'yes', '', undefined])
      expect(checkScaleGuard({ ...base, OUTBOUND_ENABLED: outbound })).toMatchObject({
        ok: false,
        reason: 'OUTBOUND_ENABLED'
      });
  });

  it('marks a run on localhost as local and never echoes a URL or password', () => {
    const local = checkScaleGuard({
      ...base,
      DATABASE_URL: 'postgres://app:secretpw@localhost:5432/k',
      DATABASE_URL_WORKER: undefined,
      DATABASE_URL_SEED: 'postgres://owner:secretpw@localhost:5432/k'
    });
    expect(local).toEqual({ ok: true, hosts: ['localhost'], environment: 'local' });
    const refused = checkScaleGuard({
      ...base,
      DATABASE_URL: 'postgres://app:secretpw@prod.example.test:5432/k'
    });
    expect(JSON.stringify(refused)).not.toContain('secretpw');
    expect(JSON.stringify(refused)).not.toContain('prod.example.test');
    expect(parseAllowedHosts(' A.test ,,b.test ')).toEqual(['a.test', 'b.test']);
  });
});
