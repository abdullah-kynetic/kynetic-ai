import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { setupAgency, agencyAdmin as caller } from '../helpers/agency';
import { recordProposalOverrides } from '@/server/proposals/lines-service';

let a: Awaited<ReturnType<typeof setupAgency>>;
const opts = () => ({ db: a.db });
const deal = 'bbbbbbbb-0000-4000-8000-000000000001';
beforeAll(async () => {
  a = await setupAgency();
});
afterAll(async () => {
  await a?.close();
});

describe('SPEC-PR-13 override audit', () => {
  it('SPEC-PR-13-A5 each override is written to the audit log with its reason', async () => {
    const r = await recordProposalOverrides(
      caller,
      {
        dealId: deal,
        overrides: [
          {
            key: 'speed_to_lead',
            setupCents: 250000,
            formulaSetupCents: 300000,
            formulaMonthlyCents: 60000,
            reason: 'Pilot discount'
          }
        ]
      },
      opts()
    );
    expect(r.audited).toBe(1);
    const rows = await a.test.admin.unsafe(
      `select after from audit_log where action='proposal.price.override'`
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0]!.after)).toContain('Pilot discount');
  });

  it('SPEC-PR-13-A5 a reason is required', async () => {
    await expect(
      recordProposalOverrides(
        caller,
        {
          dealId: deal,
          overrides: [
            {
              key: 'speed_to_lead',
              setupCents: 1,
              formulaSetupCents: 2,
              formulaMonthlyCents: 3,
              reason: ''
            }
          ]
        },
        opts()
      )
    ).rejects.toThrow();
  });
});
