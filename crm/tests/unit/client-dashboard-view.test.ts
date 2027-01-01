import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { clientActivityLabel } from '../../src/app/dashboard/client-view';
import { StatTiles } from '../../src/components/layout/stat-tiles';

describe('client dashboard activity', () => {
  it('shows results', () => {
    const shown: [string, string, string][] = [
      ['call', 'Alex call: booked an appointment (2m 5s)', 'Call'],
      ['sms', 'Text received', 'Text'],
      ['email', 'Email sent: Your estimate', 'Email'],
      ['stage_change', 'Moved from New to Won', 'Stage change'],
      ['appointment', 'Appointment booked', 'Appointment'],
      ['task', 'Task added: Fix the failed gate', 'Task'],
      ['system', 'New lead from website', 'Lead'],
      ['system', 'Referred Sam Sample', 'Lead']
    ];
    for (const [type, summary, label] of shown)
      expect(clientActivityLabel({ type, summary }), summary).toBe(label);
  });

  it('hides technical runs and failures', () => {
    const hidden: [string, string][] = [
      ['system', 'blocked: quiet_hours (sms)'],
      ['system', 'contact allowed: sms'],
      ['system', 'Alex call could not start'],
      ['system', 'Alex call status unknown: it may have been placed but was never confirmed'],
      ['automation', 'Contact decision: skip (no_consent)'],
      ['sms', 'Text failed'],
      ['sms', 'Text failed: provider_error'],
      ['email', 'Email failed: provider_error'],
      ['action_needed', 'Something'],
      ['import', 'Imported']
    ];
    for (const [type, summary] of hidden)
      expect(clientActivityLabel({ type, summary }), summary).toBeNull();
  });
});

describe('stat tiles', () => {
  const html = (count: number, href?: string) =>
    renderToStaticMarkup(
      createElement(StatTiles, {
        label: 'Numbers',
        tiles: Array.from({ length: count }, (_, i) => ({ label: `Tile ${i}`, value: i, href }))
      })
    );

  it('fills the row when two tiles are left after a module is off', () => {
    expect(html(2)).toContain('lg:grid-cols-2');
    expect(html(3)).toContain('lg:grid-cols-3');
  });

  it('makes the whole tile the link to the list behind the number', () => {
    expect(html(1, '/dashboard/leads')).toMatch(/<a[^>]*href="\/dashboard\/leads">/);
    expect(html(1)).not.toContain('<a');
  });
});
