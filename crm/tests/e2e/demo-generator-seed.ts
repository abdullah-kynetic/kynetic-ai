import { createDb } from '../../src/server/db/client';
import { fallbackBrand } from '../../src/server/demo-generator/brand-pull';
import { manualCard } from '../../src/server/demo-generator/problem-card';
import * as store from '../../src/server/demo-generator/store';
import { withPlatform } from '../../src/server/tenancy';
import type { TestDatabase } from '../helpers/db';
import {
  E2E_DEMO_ENDED_SLUG,
  E2E_DEMO_ROOM_SLUG,
  E2E_DEMO_SLUG,
  E2E_DEMO_TOKEN
} from './demo-generator-links';

/** Three synthetic demos: a ready follow-up demo, a ready room preview demo, and an ended one. */
export async function seedE2eDemoGenerator(db: TestDatabase, adminId: string): Promise<void> {
  const app = createDb(db.app);
  const staff = <T>(fn: Parameters<typeof withPlatform<T>>[1]) =>
    withPlatform({ userId: adminId, role: 'admin' }, fn, { db: app });
  const make = async (name: string, problem: 'P3' | 'P8', slug: string) => {
    const card = {
      ...manualCard({ name, website: 'https://example.test', metro: 'dfw', mainProblem: problem }),
      mainEvidence: 'Synthetic evidence for a browser test.',
      mainStrength: 'Strong' as const,
      secondProblem: problem === 'P3' ? ('P4' as const) : ('P1' as const),
      evidenceLinks: ['https://example.test/proof']
    };
    const row = await staff((tx) =>
      store.createDemo(tx, {
        card,
        brand: fallbackBrand(name, card.website, 'synthetic'),
        isSample: true,
        ownerFirstName: 'Dana',
        placeholder: true
      })
    );
    await staff((tx) => store.buildNow(tx, row.id));
    await db.admin`update demo_clients set slug = ${slug}, share_token = ${E2E_DEMO_TOKEN} where id = ${row.id}`;
    return row.id;
  };
  await make('E2E Northstar Kitchen', 'P3', E2E_DEMO_SLUG);
  await make('E2E Room Preview Remodeling', 'P8', E2E_DEMO_ROOM_SLUG);
  const ended = await make('E2E Ended Demo', 'P3', E2E_DEMO_ENDED_SLUG);
  await db.admin`update demo_clients set expires_at = now() - interval '1 day' where id = ${ended}`;
}
