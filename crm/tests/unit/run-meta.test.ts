import { describe, expect, expectTypeOf, it } from 'vitest';
import { stripRunMeta, type JobHandler } from '@/server/jobs';

describe('SPEC-O1-A11 correlation metadata never reaches job handlers', () => {
  it('SPEC-O1-A11 the stripped _corr and _run are split off and absent from the handler payload', () => {
    const corr = '6f1c2b8e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
    const run = '7a2d3c9f-2b3c-4d5e-9f0a-1b2c3d4e5f6a';
    const out = stripRunMeta({ tenantId: 't', n: 1, _corr: corr, _run: run });
    expect(out.corr).toBe(corr);
    expect(out.run).toBe(run);
    expect(out.data).toEqual({ tenantId: 't', n: 1 });
    expect(Object.keys(out.data)).not.toContain('_corr');
    expect(Object.keys(out.data)).not.toContain('_run');
  });
  it('SPEC-O1-A11 a payload without metadata, or with none at all, passes through unchanged', () => {
    expect(stripRunMeta({ a: 1 })).toEqual({ corr: undefined, run: undefined, data: { a: 1 } });
    expect(stripRunMeta(undefined)).toEqual({ corr: undefined, run: undefined, data: {} });
  });
  it('SPEC-O1-A11 handler payload types carry no correlation keys', () => {
    type Payload = Parameters<JobHandler<{ tenantId: string }>>[0];
    expectTypeOf<Payload>().toEqualTypeOf<{ tenantId: string }>();
    expectTypeOf<keyof Payload>().not.toEqualTypeOf<'_corr' | '_run' | 'tenantId'>();
  });
});
