import { describe, expect, it } from 'vitest';
import { PROBLEMS, SYSTEM_NAMES } from '@/server/demo-generator/constants';
import { planBatch } from '@/server/demo-generator/problem-card';
import {
  buildCard,
  demoPrefill,
  readPrefill,
  toDemoCard,
  withRank,
  type ScanCard
} from '@/server/problem-scan/card';
import { ESTIMATE_DISCLAIMER, PROBLEM_IDS, type ProblemId } from '@/server/problem-scan/catalog';
import type { Finding, Findings, ScanInput, Strength } from '@/server/problem-scan/types';

const SCAN_ID = '4f1d2c3b-5a6e-4f70-8a9b-0c1d2e3f4a5b';
const input: ScanInput = {
  name: 'Lone Star Kitchens',
  website: 'https://lonestar.test',
  metro: 'dfw',
  city: 'Plano',
  state: 'TX',
  rating: 4.8,
  reviewCount: 120,
  phoneLineType: 'mobile'
};
const none: Finding = { found: 'no', severity: 0, strength: 'None', evidence: [], reason: '' };
const yes = (severity: 1 | 2 | 3, strength: Strength, reason = 'why'): Finding => ({
  found: 'yes',
  severity,
  strength,
  evidence: [{ url: 'https://pagespeed.web.dev/x', date: '2026-12-25', note: 'run' }],
  reason
});
const findings = (over: Partial<Record<ProblemId, Finding>>): Findings =>
  Object.fromEntries(PROBLEM_IDS.map((id) => [id, over[id] ?? none])) as Findings;
const card = (over: Partial<Record<ProblemId, Finding>>) =>
  buildCard({
    scanId: SCAN_ID,
    input,
    signals: {},
    findings: findings(over),
    fitScore: 70,
    fitReasons: [],
    sizeScore: 0.5,
    now: new Date('2026-12-25T12:00:00Z')
  });

describe('problem card', () => {
  it('names the primary problem, its evidence, the system and the estimate line', () => {
    const c = card({ P8: yes(3, 'Strong', 'mobile PageSpeed 28/100'), P1: yes(2, 'Medium') });
    expect(c.primary).toMatchObject({
      id: 'P8',
      strength: 'Strong',
      systemName: 'Room Remodel Preview Site'
    });
    expect(c.primary!.evidence[0]).toMatchObject({
      url: 'https://pagespeed.web.dev/x',
      date: '2026-12-25'
    });
    expect(c.second?.id).toBe('P1');
    expect(c.estimateLine).toBe(
      'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.'
    );
    expect(c.estimateLine).toBe(ESTIMATE_DISCLAIMER);
  });
  it('a dollar figure is never invented: without audit numbers the estimate says not confirmed', () => {
    const c = card({ P8: yes(3, 'Strong') });
    expect(c.estimate?.status).toBe('not_confirmed');
    expect(c.estimate?.headline).toBeNull();
    expect(c.estimate?.disclaimer).toBe(ESTIMATE_DISCLAIMER);
  });
  it('only Weak findings: no primary problem, no estimate, no demo card', () => {
    const c = card({ P1: yes(3, 'Weak'), P11: yes(1, 'Weak') });
    expect(c.primary).toBeNull();
    expect(c.headline).toBe('no provable problem yet');
    expect(c.estimate).toBeNull();
    expect(toDemoCard(c)).toBeNull();
    expect(demoPrefill(c)).toBeNull();
  });
  it('a Weak second problem is kept on the card but flagged as never in the Loom', () => {
    const c = card({ P8: yes(3, 'Strong'), P11: yes(1, 'Weak') });
    expect(c.second?.id).toBe('P11');
    expect(c.secondInLoom).toBe(false);
    expect(demoPrefill(c)!.secondProblem).toBeNull();
  });
});

describe('hand-off to the Demo Generator form', () => {
  it('pre-fills business name, website, metro and the system for the primary problem', () => {
    const c = withRank(card({ P3: yes(3, 'Medium'), P8: yes(2, 'Strong') }), { rank: 2, batch: 1 });
    const p = demoPrefill(c)!;
    expect(p).toMatchObject({
      scanId: SCAN_ID,
      name: 'Lone Star Kitchens',
      website: 'https://lonestar.test',
      metro: 'dfw',
      mainProblem: 'P3',
      system: PROBLEMS.P3.system,
      systemName: SYSTEM_NAMES.estimate_followup
    });
    const url = new URL(p.href, 'https://portal.test');
    expect(url.pathname).toBe('/admin/demo-generator');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      scan: SCAN_ID,
      name: 'Lone Star Kitchens',
      website: 'https://lonestar.test',
      metro: 'dfw',
      mainProblem: 'P3',
      secondProblem: 'P8'
    });
  });
  it('the form reads the same values back, and ignores anything malformed', () => {
    const p = demoPrefill(card({ P7: yes(3, 'Strong') }))!;
    const sp = Object.fromEntries(new URL(p.href, 'https://portal.test').searchParams);
    expect(readPrefill(sp)).toEqual({
      scanId: SCAN_ID,
      name: 'Lone Star Kitchens',
      website: 'https://lonestar.test',
      metro: 'dfw',
      mainProblem: 'P7',
      secondProblem: ''
    });
    expect(
      readPrefill({ scan: 'nope', mainProblem: 'P99', secondProblem: ['P2', 'P3'] })
    ).toMatchObject({
      scanId: '',
      mainProblem: '',
      secondProblem: 'P2'
    });
  });
  it('every problem maps to the generator system for its single-problem demo (map section 4)', () => {
    for (const id of PROBLEM_IDS) {
      const p = demoPrefill(
        card({ [id]: yes(3, 'Strong') } as Partial<Record<ProblemId, Finding>>)
      )!;
      expect(p.system).toBe(PROBLEMS[id].system);
      expect(p.mainProblem).toBe(id);
    }
  });
  it('the generator card carries the scan evidence and is accepted by the generator batch planner', () => {
    const c = withRank(card({ P8: yes(3, 'Strong', 'mobile PageSpeed 28/100') }), {
      rank: 1,
      batch: 1
    });
    const d = toDemoCard(c)!;
    expect(d).toMatchObject({
      name: 'Lone Star Kitchens',
      mainProblem: 'P8',
      mainEvidence: 'mobile PageSpeed 28/100',
      mainStrength: 'Strong',
      rank: 1,
      batch: 1,
      skipReason: null
    });
    expect(d.evidenceLinks).toEqual(['https://pagespeed.web.dev/x']);
    const plan = planBatch([d], 1);
    expect(plan.toQueue).toHaveLength(1);
    expect(plan.skipped).toHaveLength(0);
  });
  it('a FL business never becomes a demo card', () => {
    const c: ScanCard = { ...card({ P8: yes(3, 'Strong') }), state: 'FL' };
    expect(toDemoCard(c)!.skipReason).toMatch(/FL/);
  });
});
