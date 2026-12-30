import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockNetwork } from './ai-team-offline-guard';

const env = { MANAGED_AI_TEAM_VIEW_ENABLED: true };
const override = {
  view: null as null | ReturnType<typeof import('@/server/ai-team/demo').buildDemoView>
};

vi.mock('@/server/env', () => ({ getEnv: () => env }));
vi.mock('@/components/layout/page-container', () => ({
  PortalPageContainer: ({
    pageTitle,
    pageDescription,
    children
  }: {
    pageTitle: string;
    pageDescription?: string;
    children: ReactNode;
  }) =>
    createElement(
      'main',
      null,
      createElement('h1', null, pageTitle),
      createElement('p', null, pageDescription),
      children
    )
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  }
}));
vi.mock('@/server/ai-team/demo', async (orig) => {
  const real = await orig<typeof import('@/server/ai-team/demo')>();
  return { ...real, buildDemoView: () => override.view ?? real.buildDemoView() };
});

import AiTeamPage from '@/app/dashboard/ai-team/page';
import * as demo from '@/server/ai-team/demo';

const render = () => renderToStaticMarkup(AiTeamPage());

describe('AI team view: demo data and empty state (offline)', () => {
  beforeEach(() => {
    override.view = null;
    blockNetwork();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the page says demo data and the business name says fake data', () => {
    const html = render();
    expect(html).toContain('Demo data only.');
    expect(demo.DEMO_BUSINESS).toMatch(/fake data/i);
    expect(html).toContain(demo.DEMO_BUSINESS);
  });

  it('roster, outcomes and optimization log all come from demo.ts', () => {
    const html = render();
    for (const e of demo.DEMO_EMPLOYEES) expect(html).toContain(e.name);
    for (const l of demo.DEMO_LOG) expect(html).toContain(l.change.replace(/'/g, '&#x27;'));
    expect(html).toContain(`${demo.DEMO_OUTCOMES.fastResponsePercent}%`);
    expect(html).toContain(String(demo.DEMO_OUTCOMES.missedCallsSaved));
    expect(html).toContain('$18,600');
    expect(html).toContain('Weekly optimization log');
    expect(html).toContain('(demo)');
  });

  it('buildDemoView returns copies, so a render cannot mutate the demo constants', () => {
    const v = demo.buildDemoView();
    v.employees[0].actionsThisWeek = 9999;
    v.outcomes.missedCallsSaved = 9999;
    expect(demo.DEMO_EMPLOYEES[0].actionsThisWeek).not.toBe(9999);
    expect(demo.DEMO_OUTCOMES.missedCallsSaved).not.toBe(9999);
  });

  it('demo data contains no email, phone number or url', () => {
    const text = JSON.stringify([demo.DEMO_EMPLOYEES, demo.DEMO_LOG, demo.DEMO_BUSINESS]);
    expect(text).not.toMatch(/@|https?:|\b\d{3}[-. )]\d{3}[-. ]\d{4}\b/);
  });

  it('an empty view renders without errors and shows both empty messages', () => {
    override.view = {
      businessName: 'Empty Synthetic Co. (fake data)',
      periodLabel: 'Last 30 days (demo)',
      employees: [],
      outcomes: {
        fastResponsePercent: 0,
        missedCallsSaved: 0,
        staleQuotesReengaged: 0,
        recoveredRevenueCents: 0
      },
      revShareCents: 0,
      log: []
    };
    const html = render();
    expect(html).toContain('No AI employees are set up yet.');
    expect(html).toContain('No changes logged yet this month.');
    expect(html).toContain('0 actions this week');
    expect(html).toContain('$0');
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });
});
