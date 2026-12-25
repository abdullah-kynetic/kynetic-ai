import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseBrandHtml } from '@/server/demo-generator/brand-pull';
import { buildBrief } from '@/server/demo-generator/brief';
import { buildCustomValues } from '@/server/demo-generator/custom-values';
import { manualCard } from '@/server/demo-generator/problem-card';
import { processJob, type ClaimedJob, type WorkerDeps } from '@/server/demo-generator/worker-core';
import type { ClaudeRunner } from '@/server/demo-generator/claude-runner';

const brand = parseBrandHtml(
  readFileSync('tests/fixtures/demo-generator/sample-site.html', 'utf8'),
  readFileSync('tests/fixtures/demo-generator/sample-site.css', 'utf8'),
  'https://www.northstarkb.test/'
);
const card = {
  ...manualCard({
    name: 'Northstar Kitchen & Bath',
    website: 'https://www.northstarkb.test',
    metro: 'dfw',
    mainProblem: 'P3'
  }),
  secondProblem: 'P4' as const,
  mainEvidence: 'Reviews say quotes were never followed up.',
  mainStrength: 'Strong' as const
};
const values = buildCustomValues({
  slug: 'northstar',
  businessName: card.name,
  website: card.website,
  metro: 'dfw',
  brand,
  card,
  ownerFirstName: 'Dana'
});
const claimed: ClaimedJob = {
  job: { id: '00000000-0000-4000-8000-000000000001', attempt: 1 },
  demo: {
    id: 'd',
    slug: 'northstar',
    businessName: card.name,
    websiteUrl: card.website,
    mainProblem: 'P3',
    customValues: values,
    problemCard: card,
    buildBrief: buildBrief({ card, values, slug: 'northstar' })
  }
};

function deps(over: Partial<WorkerDeps> & { claude?: ClaudeRunner | null } = {}) {
  const calls: { action: string; body: Record<string, unknown> }[] = [];
  const d: WorkerDeps = {
    api: async (action, body) => {
      calls.push({ action, body });
      return { ok: true, proceed: !(action === 'brand-check' && body.confidence === 'low') };
    },
    claude: null,
    screenshot: async () => ({ desktop: '/tmp/d.jpg', mobile: '/tmp/m.jpg' }),
    readScreenshotDataUri: async () => 'data:image/jpeg;base64,AAAA',
    workDir: '/tmp/work',
    ...over
  };
  return { d, calls };
}
const ans =
  (c: string): ClaudeRunner =>
  async (prompt) =>
    prompt.includes('checking whether brand values')
      ? { ok: true, text: `{"confidence":"${c}","reason":"seen"}` }
      : { ok: true, text: 'x' };

describe('worker job flow', () => {
  it('high confidence: brand check, then build, then posts outputs (deterministic when claude is absent)', async () => {
    const { d, calls } = deps();
    const r = await processJob(claimed, d);
    expect(r.result).toBe('done');
    expect(calls.map((c) => c.action)).toEqual(['brand-check', 'outputs']);
    expect(calls[0].body).toMatchObject({ confidence: 'not_checked' });
    expect((calls[1].body.outputs as { generatedBy: string }).generatedBy).toBe('deterministic');
    expect(r.log.join(' ')).toMatch(/claude -p not available/);
  });
  it('low confidence pauses the job and does not build', async () => {
    const { d, calls } = deps({ claude: ans('low') });
    const r = await processJob(claimed, d);
    expect(r.result).toBe('paused_for_review');
    expect(calls.map((c) => c.action)).toEqual(['brand-check']);
  });
  it('medium confidence builds right away and keeps a guarded claude script', async () => {
    const polished = 'x'.repeat(10) + ' ' + 'Hi Dana, here is the polished script. '.repeat(10);
    const claude: ClaudeRunner = async (p) =>
      p.includes('checking whether brand values')
        ? { ok: true, text: '{"confidence":"medium","reason":"close"}' }
        : { ok: true, text: polished };
    const { d, calls } = deps({ claude });
    const r = await processJob(claimed, d);
    expect(r.result).toBe('done');
    expect((calls[1].body.outputs as { generatedBy: string; loomScript: string }).generatedBy).toBe(
      'claude'
    );
  });
  it('keeps the deterministic script when claude writes a named assistant or an unlabeled dollar figure', async () => {
    for (const bad of [
      'Hi Dana. Meet Maya, our assistant. '.repeat(12),
      'Hi Dana. You will make $50,000 more. '.repeat(12)
    ]) {
      const claude: ClaudeRunner = async (p) =>
        p.includes('checking whether brand values')
          ? { ok: true, text: '{"confidence":"high","reason":"ok"}' }
          : { ok: true, text: bad };
      const { d, calls } = deps({ claude });
      expect((await processJob(claimed, d)).result).toBe('done');
      expect((calls[1].body.outputs as { generatedBy: string }).generatedBy).toBe('deterministic');
    }
  });
  it('a usage limit during the brand check or the build reports the limit and stops', async () => {
    const limit: ClaudeRunner = async () => ({
      ok: false,
      kind: 'usage_limit',
      resetAt: '2099-01-01T00:00:00.000Z',
      message: 'limit'
    });
    const first = deps({ claude: limit });
    expect((await processJob(claimed, first.d)).result).toBe('waiting_for_reset');
    expect(first.calls).toEqual([
      { action: 'limit', body: { jobId: claimed.job.id, resetAt: '2099-01-01T00:00:00.000Z' } }
    ]);
    let n = 0;
    const second = deps({ claude: async (p) => (++n === 1 ? ans('high')(p) : limit(p)) });
    expect((await processJob(claimed, second.d)).result).toBe('waiting_for_reset');
    expect(second.calls.map((c) => c.action)).toEqual(['brand-check', 'limit']);
  });
  it('reports a failure instead of throwing', async () => {
    const { d, calls } = deps({
      screenshot: vi.fn().mockRejectedValue(new Error('browser crashed'))
    });
    const r = await processJob(claimed, d);
    expect(r.result).toBe('failed');
    expect(calls.at(-1)).toMatchObject({ action: 'fail', body: { error: 'browser crashed' } });
  });
});
