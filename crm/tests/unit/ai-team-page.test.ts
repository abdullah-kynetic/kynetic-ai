import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = { MANAGED_AI_TEAM_VIEW_ENABLED: false };
vi.mock('@/server/env', () => ({ getEnv: () => env }));
vi.mock('@/components/layout/page-container', () => ({
  PortalPageContainer: ({ pageTitle, children }: { pageTitle: string; children: ReactNode }) =>
    createElement('main', null, createElement('h1', null, pageTitle), children)
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  }
}));

import AiTeamPage from '@/app/dashboard/ai-team/page';

describe('AI team page', () => {
  beforeEach(() => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = false;
  });
  it('answers not found while the flag is off', () => {
    expect(() => AiTeamPage()).toThrow('NEXT_NOT_FOUND');
  });
  it('shows roster, outcomes and log when the flag is on', () => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = true;
    const html = renderToStaticMarkup(AiTeamPage());
    for (const text of [
      'Speed to Lead',
      'Last upgraded',
      'Fast responses',
      'Missed calls saved',
      'Stale quotes re-engaged',
      'Recovered revenue',
      '25%',
      '$4,650',
      'Weekly optimization log',
      'Paused',
      'fake data'
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('Missed Call Text Back');
  });
});
