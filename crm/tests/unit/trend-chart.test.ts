import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TrendChart } from '@/app/dashboard/trend-chart';

const render = (days: { day: string; leads: number; estimatesBooked: number }[]) =>
  renderToStaticMarkup(createElement(TrendChart, { days, label: 'Daily leads' }));

describe('TrendChart', () => {
  it('draws both lines with a text alternative and a tooltip per day', () => {
    const html = render([
      { day: '2026-01-01', leads: 0, estimatesBooked: 0 },
      { day: '2026-01-02', leads: 5, estimatesBooked: 3 }
    ]);
    expect(html).toContain('role="img" aria-label="Daily leads"');
    expect(html).toContain('M0.0 240.0L1000.0 40.0');
    expect(html).toContain('<title>2026-01-02: 5 leads, 3 booked</title>');
    // An odd peak rounds up, so the middle label is a whole number.
    expect(html).toContain('<span>6</span><span>3</span><span>0</span>');
  });

  it('handles one day and days with nothing in them', () => {
    const html = render([{ day: '2026-01-01', leads: 0, estimatesBooked: 0 }]);
    expect(html).toContain('M500.0 240.0h0');
    expect(html).not.toContain('NaN');
  });
});
