import type postgres from 'postgres';
import { DEFAULT_STAGES } from '../../src/server/deals/pipelines';

/**
 * Gives a synthetic tenant the default stages and `count` made up open deals, spread over the first
 * `stages` of them. For the pipeline browser tests and the P5 performance run.
 */
export async function seedBoardDeals(
  admin: postgres.Sql,
  tenantId: string,
  count: number,
  opts: { title: string; stages: number; ownerId?: string }
) {
  const [pipeline] =
    await admin`select id from pipelines where tenant_id = ${tenantId} and is_default limit 1`;
  const have = await admin`select name from pipeline_stages where pipeline_id = ${pipeline!.id}`;
  for (const [position, [name, probability, isWon, isLost]] of DEFAULT_STAGES.entries()) {
    if (have.some((s) => s.name === name)) continue;
    await admin`insert into pipeline_stages (tenant_id, pipeline_id, name, position, probability, is_won, is_lost)
      values (${tenantId}, ${pipeline!.id}, ${name}, ${position}, ${probability}, ${isWon}, ${isLost})`;
  }
  const stageRows = await admin`select id from pipeline_stages
    where pipeline_id = ${pipeline!.id} and not is_won and not is_lost order by position limit ${opts.stages}`;
  const rows = Array.from({ length: count }, (_, i) => {
    return {
      tenant_id: tenantId,
      pipeline_id: pipeline!.id as string,
      stage_id: stageRows[i % stageRows.length]!.id as string,
      title: `${opts.title} ${String(i + 1).padStart(3, '0')}`,
      value_cents: 100_000 + i * 2500,
      source: i % 2 ? 'web form' : 'referral',
      expected_close: `2027-02-${String((i % 27) + 1).padStart(2, '0')}`,
      owner_id: opts.ownerId ?? null,
      // After the seeded deal ('a0'), in order. Keys never end in the zero digit.
      position: `b${String(i).padStart(4, '0')}1`
    };
  });
  await admin`insert into deals ${admin(rows)}`;
}
