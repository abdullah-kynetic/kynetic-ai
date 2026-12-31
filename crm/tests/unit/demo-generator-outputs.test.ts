import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DemoView, EndedView, EstimateCard } from '@/components/demo-generator/demo-view';
import { buildBrief } from '@/server/demo-generator/brief';
import { parseBrandHtml } from '@/server/demo-generator/brand-pull';
import {
  BRAND_LINE,
  CTA_LABEL,
  DEMO_BANNER,
  ESTIMATE_DISCLAIMER,
  ESTIMATE_NOT_CONFIRMED,
  PROBLEMS,
  PROBLEM_IDS,
  type ProblemId
} from '@/server/demo-generator/constants';
import { buildCustomValues, type CustomValues } from '@/server/demo-generator/custom-values';
import { buildEstimate, labeledMoney } from '@/server/demo-generator/estimate';
import { buildDemoOutputs, checkOutputs, type DemoOutputs } from '@/server/demo-generator/outputs';
import { manualCard, type ProblemCard } from '@/server/demo-generator/problem-card';

const brand = parseBrandHtml(
  readFileSync('tests/fixtures/demo-generator/sample-site.html', 'utf8'),
  readFileSync('tests/fixtures/demo-generator/sample-site.css', 'utf8'),
  'https://www.northstarkb.test/'
);
const AUDIT = {
  leadsPerMonth: 40,
  callsPerMonth: 120,
  quotesPerMonth: 25,
  pastCustomerCount: 900,
  missedEstimateVisitsPerMonth: 6,
  averageJob: 24000
};

function demoFor(
  problem: ProblemId,
  second: ProblemId | null = 'P2',
  audit: CustomValues['audit'] = {}
) {
  const card: ProblemCard = {
    ...manualCard({
      name: 'Northstar Kitchen & Bath',
      website: 'https://www.northstarkb.test',
      metro: 'dfw',
      mainProblem: problem
    }),
    secondProblem: second,
    mainEvidence: 'Evidence line for the main problem.',
    mainStrength: 'Strong',
    evidenceLinks: ['https://www.northstarkb.test/contact']
  };
  const values = buildCustomValues({
    slug: 'northstar',
    businessName: card.name,
    website: card.website,
    metro: 'dfw',
    brand,
    card,
    ownerFirstName: 'Dana',
    audit,
    today: '2026-12-25'
  });
  const outputs = buildDemoOutputs({ card, values, slug: 'northstar' });
  return { card, values, outputs };
}

describe('estimates never invent a number', () => {
  it('say "Dollar estimate: not confirmed" with no sourced basis', () => {
    for (const p of ['P5', 'P7', 'P8', 'P9', 'P10', 'P11', 'P13', 'P14'] as const) {
      const e = buildEstimate(p, AUDIT);
      expect(e).toMatchObject({
        status: 'not_confirmed',
        label: ESTIMATE_NOT_CONFIRMED,
        headline: null,
        low: null,
        high: null
      });
    }
    // Problems that need the owner's numbers stay "not confirmed" until the audit gives them.
    for (const p of ['P1', 'P2', 'P3', 'P4', 'P12'] as const)
      expect(buildEstimate(p, {}).status).toBe('not_confirmed');
  });
  it('compute from audit numbers and labeled benchmarks, listing inputs, sources and assumptions', () => {
    const e = buildEstimate('P1', AUDIT);
    expect(e.status).toBe('estimated');
    expect(e.label).toBe('Estimate');
    // 40 leads x 23% x 20-30% x $24,000
    expect(e.low).toBe(Math.round(40 * 0.23 * 0.2 * 24000));
    expect(e.high).toBe(Math.round(40 * 0.23 * 0.3 * 24000));
    expect(e.inputs.map((i) => i.kind)).toEqual(['audit', 'benchmark', 'benchmark', 'audit']);
    expect(e.inputs.every((i) => i.source.length > 5)).toBe(true);
    expect(e.assumptions.length).toBeGreaterThan(0);
    expect(e.disclaimer).toBe(ESTIMATE_DISCLAIMER);
  });
  it('marks the median job and close rate as assumptions when the owner gave neither', () => {
    const e = buildEstimate('P3', { quotesPerMonth: 10 });
    expect(e.inputs.find((i) => i.label === 'Average job')?.kind).toBe('benchmark');
    expect(e.assumptions.join(' ')).toMatch(/median renovation spend/);
  });
  it('every printed dollar amount carries its label', () => {
    expect(labeledMoney(1200, 'Sample')).toBe('$1,200 (sample)');
    expect(labeledMoney(1200, 'Estimate')).toBe('$1,200 (estimate)');
  });
});

describe('build brief per main problem', () => {
  it.each(PROBLEM_IDS)(
    '%s names its one module, the brand rules, and keeps the second problem out of the build',
    (p) => {
      const { card, values } = demoFor(p, p === 'P2' ? 'P3' : 'P2');
      const brief = buildBrief({ card, values, slug: 'northstar' });
      const info = PROBLEMS[p];
      expect(brief).toContain(`Module: ${info.module}`);
      expect(brief).toContain(BRAND_LINE);
      expect(brief).toContain(`"${CTA_LABEL}"`);
      expect(brief).toContain(DEMO_BANNER);
      expect(brief).toContain(ESTIMATE_DISCLAIMER);
      expect(brief).toMatch(/Do NOT build a module for it/);
      expect(brief).toMatch(/Loom beats \(60 to 90 seconds, face on camera\)/);
      expect(brief).toMatch(/390 px/);
      expect(brief).toMatch(/Nothing can send/);
    }
  );
});

describe('outputs for every problem', () => {
  it.each(PROBLEM_IDS)(
    '%s builds, passes the guardrails, and has no unlabeled dollar figure or assistant name',
    (p) => {
      for (const audit of [{}, AUDIT]) {
        const { outputs, values } = demoFor(p, 'P6', audit);
        expect(checkOutputs(outputs, values.business.owner_first_name)).toEqual([]);
        expect(outputs.estimate.disclaimer).toBe(ESTIMATE_DISCLAIMER);
        expect(outputs.moduleKind).toBe(PROBLEMS[p].module);
        expect(JSON.stringify({ ...outputs, estimate: null, loomScript: '' })).not.toMatch(
          /\$\s?\d/
        );
        for (const line of outputs.loomScript.split('\n'))
          if (/\$\s?\d/.test(line)) expect(line).toMatch(/estimate/i);
        expect(JSON.stringify(outputs)).not.toMatch(/\b(alex|maya|nora|emily)\b/i);
      }
    }
  );
  it('the Loom script is filled in with beats, one sentence on the second problem, and the estimate beat only when sourced', () => {
    const notSourced = demoFor('P1', 'P2').outputs.loomScript;
    expect(notSourced).toMatch(/Proof beat/);
    expect(notSourced).toMatch(/Building-it beat/);
    expect(notSourced).toMatch(/Second problem, one sentence only/);
    expect(notSourced).not.toMatch(/Estimate beat/);
    expect(notSourced).toContain(CTA_LABEL);
    const sourced = demoFor('P1', 'P2', { leadsPerMonth: 40 }).outputs.loomScript;
    expect(sourced).toMatch(/Estimate beat.*an estimate of/);
    const room = demoFor('P8', null).outputs.loomScript;
    expect(room).toMatch(/current site next to the new one/);
    expect(room).not.toMatch(/Second problem/);
  });
  it('rejects outputs that promise results, name an assistant, or drop the estimate line', () => {
    const { outputs } = demoFor('P3');
    const bad = (patch: Partial<DemoOutputs>) => checkOutputs({ ...outputs, ...patch }, 'Dana');
    expect(bad({ loomScript: `${outputs.loomScript}\nWe guarantee results.` }).join(' ')).toMatch(
      /promises/
    );
    expect(
      bad({ loomScript: `${outputs.loomScript}\nAsk Maya, our assistant.` }).join(' ')
    ).toMatch(/named assistant/);
    expect(bad({ estimate: { ...outputs.estimate, disclaimer: 'It is fine.' } }).join(' ')).toMatch(
      /disclaimer/
    );
    expect(bad({ loomScript: `${outputs.loomScript}\nYou will make $50,000.` }).join(' ')).toMatch(
      /unlabeled dollar/
    );
    // The owner may be called Alex: that is a person, not an assistant.
    expect(
      checkOutputs({ ...outputs, loomScript: `${outputs.loomScript}\nHi Alex.` }, 'Alex')
    ).toEqual([]);
  });
});

describe('the share page', () => {
  const render = (
    p: ProblemId,
    second: ProblemId | null = 'P4',
    audit: CustomValues['audit'] = {}
  ) => {
    const { outputs, values } = demoFor(p, second, audit);
    return renderToStaticMarkup(createElement(DemoView, { outputs, values }));
  };
  it.each(PROBLEM_IDS)(
    '%s shows the brand line, banner and button exactly, in the right order',
    (p) => {
      const html = render(p);
      expect(html).toContain(BRAND_LINE);
      expect(html).toContain(DEMO_BANNER);
      expect(html).toContain(`>${CTA_LABEL}</a>`);
      expect(html).toContain(ESTIMATE_DISCLAIMER);
      const order = [
        DEMO_BANNER,
        'What we noticed',
        PROBLEMS[p].moduleTitle,
        'What it could mean',
        'Next step'
      ].map((s) => html.indexOf(s));
      expect(order.every((i) => i >= 0)).toBe(true);
      expect(order).toEqual(order.toSorted((a, b) => a - b));
      expect(html).not.toMatch(/\b(alex|maya|nora|emily)\b/i);
    }
  );
  it('every sample dollar amount on the page is followed by its Sample label', () => {
    for (const p of PROBLEM_IDS) {
      const html = render(p);
      for (const m of html.matchAll(/\$\d[\d,]*/g)) {
        // The text that follows the amount, with tags removed, must start with the label.
        const after = html.slice(m.index! + m[0].length).replace(/<[^>]*>/g, '');
        expect(after, `${p}: ${m[0]}`).toMatch(/^(Sample|Estimate)/);
      }
    }
  });
  it('renders only the main problem module, never a module for the second problem', () => {
    const html = render('P3', 'P4');
    expect(html).toContain('No estimate goes quiet');
    expect(html).not.toContain(PROBLEMS.P4.moduleTitle);
    expect(html).not.toContain('Past customer');
    expect(html).not.toContain('Check-in message');
    const room = render('P8', 'P1');
    expect(room).not.toContain(PROBLEMS.P1.moduleTitle);
    expect(room).not.toContain('Instant reply');
  });
  it('shows "Not sent" on simulated messages and a Sample image label on room images', () => {
    expect(render('P3')).toContain('Not sent');
    const room = render('P8');
    expect(room).toContain('Sample image');
    expect(room).toContain('Your current site');
    expect(room).toContain('PLACEHOLDER');
  });
  it('shows "Dollar estimate: not confirmed" when there is no sourced basis, and the labeled estimate when there is', () => {
    expect(render('P8')).toContain(ESTIMATE_NOT_CONFIRMED);
    const html = render('P1', null, { leadsPerMonth: 40 });
    expect(html).toContain('>Estimate<');
    expect(
      renderToStaticMarkup(createElement(EstimateCard, { e: buildEstimate('P1', AUDIT) }))
    ).toContain(ESTIMATE_DISCLAIMER);
  });
  it('uses the business colors and the ended page says exactly "This demo has ended"', () => {
    expect(render('P3')).toContain('--d-primary:#1f6f5c');
    expect(renderToStaticMarkup(createElement(EndedView))).toContain('This demo has ended');
  });
});

describe('no named assistant and no way to send', () => {
  const roots = [
    'src/server/demo-generator',
    'src/components/demo-generator',
    'src/app/demo',
    'src/app/admin/demo-generator',
    'src/app/api/demo-worker'
  ];
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) =>
      statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]
    );
  const sources = roots.flatMap(files).filter((f) => /\.(ts|tsx)$/.test(f));
  it('no demo file imports a messaging, calling, email, provider or job-queue module', () => {
    const banned =
      /from ['"]@?\/?(?:\.\.\/)*(?:server\/)?(messaging|outbound|adapters|email|calls|call-results|receptionist|held-sends|integrations|missed-call|notifications|jobs|referral-requests|reviews|estimate-reminders|booking-public)(?:\/|['"])/;
    for (const f of sources) {
      const bad = readFileSync(f, 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('import ') && banned.test(l));
      expect(bad, f).toEqual([]);
    }
  });
  it('no demo source names an assistant outside the worker guardrail text', () => {
    for (const f of sources.filter(
      (x) => !x.endsWith('worker-core.ts') && !x.endsWith('outputs.ts')
    )) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/\b(Alex|Maya|Siri|Jarvis)\b/);
    }
  });
});
