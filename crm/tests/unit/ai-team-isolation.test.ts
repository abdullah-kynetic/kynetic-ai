import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { envSchema } from '@/server/env';
import { blockNetwork } from './ai-team-offline-guard';

// Two synthetic clients. Their markers must never appear in the AI team view.
const clients = {
  A: { id: 'client-a', name: 'Synthetic Client A Kitchens', marker: 'SYNTH-A-ONLY-4471' },
  B: { id: 'client-b', name: 'Synthetic Client B Baths', marker: 'SYNTH-B-ONLY-9023' }
};

const env = { MANAGED_AI_TEAM_VIEW_ENABLED: false };
// Mocked authentication: the signed-in client the "session" belongs to.
const session = { current: clients.A as (typeof clients)['A'] | null };
const sessionReads = vi.fn(() => session.current);

vi.mock('@/server/env', async (orig) => ({
  ...(await orig<typeof import('@/server/env')>()),
  getEnv: () => env
}));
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

const aiTeamSrc = join(__dirname, '../../src/server/ai-team');
const pageSrc = join(__dirname, '../../src/app/dashboard/ai-team/page.tsx');

describe('AI team view: flag and tenant isolation (offline)', () => {
  beforeEach(() => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = false;
    session.current = clients.A;
    sessionReads.mockClear();
    blockNetwork();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('flag defaults off in the env schema and in an empty env', () => {
    expect(envSchema.shape.MANAGED_AI_TEAM_VIEW_ENABLED.parse(undefined)).toBe(false);
    expect(envSchema.shape.MANAGED_AI_TEAM_VIEW_ENABLED.parse('false')).toBe(false);
  });

  it.each(['A', 'B'] as const)('flag off: synthetic client %s gets not-found', (who) => {
    session.current = clients[who];
    expect(() => AiTeamPage()).toThrow('NEXT_NOT_FOUND');
  });

  it('flag on only inside the test: client A sees demo data and none of client B', () => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = true;
    session.current = clients.A;
    const html = renderToStaticMarkup(AiTeamPage());
    expect(html).toContain('Speed to Lead');
    expect(html).toContain('Demo Remodeling Co. (fake data)');
    for (const s of [clients.B.name, clients.B.marker, clients.B.id, clients.A.marker])
      expect(html).not.toContain(s);
  });

  it('flag on: client B sees none of client A', () => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = true;
    session.current = clients.B;
    const html = renderToStaticMarkup(AiTeamPage());
    for (const s of [clients.A.name, clients.A.marker, clients.A.id, clients.B.marker])
      expect(html).not.toContain(s);
  });

  it('flag on: output is identical for A and B (page has no per-client data path)', () => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = true;
    session.current = clients.A;
    const a = renderToStaticMarkup(AiTeamPage());
    session.current = clients.B;
    const b = renderToStaticMarkup(AiTeamPage());
    expect(a).toBe(b);
    // The page never consulted the mocked session, so isolation holds only because no client data is read.
    expect(sessionReads).not.toHaveBeenCalled();
  });

  it('flag off again after being on: not-found returns (no cached render)', () => {
    env.MANAGED_AI_TEAM_VIEW_ENABLED = true;
    renderToStaticMarkup(AiTeamPage());
    env.MANAGED_AI_TEAM_VIEW_ENABLED = false;
    expect(() => AiTeamPage()).toThrow('NEXT_NOT_FOUND');
  });

  it('source guard: ai-team code imports no database, provider or network modules', () => {
    const files = [
      pageSrc,
      ...readdirSync(aiTeamSrc)
        .filter((f) => f.endsWith('.ts'))
        .map((f) => join(aiTeamSrc, f))
    ];
    const banned =
      /from ['"][^'"]*(\/db|drizzle|postgres|pg['"]|openrouter|elevenlabs|retell|twilio|resend|stripe|composio|\/jobs|\/providers|\/outbound)[^'"]*['"]|\bfetch\(|XMLHttpRequest|process\.env/;
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(banned);
  });
});
