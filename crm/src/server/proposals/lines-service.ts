import { z } from 'zod';
import type { StaffCaller } from '../admin/users';
import { inAgency } from '../agency/index';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { parseInput } from '../validation';

// SPEC-PR-13-A5: every hand override of a formula price is audited with its reason.
type Options = { db?: Db };

const cents = z.number().int().min(0).max(100_000_000);
const input = z.strictObject({
  dealId: z.uuid(),
  overrides: z
    .array(
      z
        .strictObject({
          key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
          setupCents: cents.optional(),
          monthlyCents: cents.optional(),
          formulaSetupCents: cents,
          formulaMonthlyCents: cents,
          reason: z.string().trim().min(3).max(500)
        })
        .refine((o) => o.setupCents !== undefined || o.monthlyCents !== undefined)
    )
    .min(1)
    .max(30)
});

export async function recordProposalOverrides(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<{ audited: number }> {
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
  const { dealId, overrides } = parseInput(input, raw);
  return inAgency(
    caller,
    async (tx) => {
      for (const o of overrides)
        await audit(tx, {
          action: 'proposal.price.override',
          entity: 'agency_deal',
          entityId: dealId,
          after: o
        });
      return { audited: overrides.length };
    },
    opts
  );
}
