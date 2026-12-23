import { describe, it, expect } from 'vitest';
import { earlyCancel, monthsOwed, FEE_FREE_DAYS_PAST_TARGET } from '@/server/agency/cancel-terms';

const base = {
  targetGoLive: '2027-01-01',
  goLiveAt: null,
  termStart: '2026-12-01',
  termMonths: 6,
  monthlyCents: 100000
};
describe('S1-14 fee-free cancel boundary', () => {
  it('S1-14-A1 59 days past target still owes the rest of the term', () => {
    const r = earlyCancel({ ...base, cancelDate: '2027-03-01' }); // 59 days
    expect(r).toMatchObject({
      feeFree: false,
      reason: 'within_window',
      daysPastTarget: 59
    });
  });
  it('S1-14-A2 exactly 60 days past target is fee-free', () => {
    const r = earlyCancel({ ...base, cancelDate: '2027-03-02' });
    expect(r).toMatchObject({
      feeFree: true,
      owedCents: 0,
      daysPastTarget: 60
    });
    expect(FEE_FREE_DAYS_PAST_TARGET).toBe(60);
  });
  it('S1-14-A3 61 days past target is fee-free', () => {
    expect(earlyCancel({ ...base, cancelDate: '2027-03-03' })).toMatchObject({
      feeFree: true
    });
  });
  it('S4-F1-A1 a handoff date alone never makes a cancel fee-free, however old it is', () => {
    const r = earlyCancel({
      ...base,
      handoffAt: '2026-12-01',
      cancelDate: '2027-02-01'
    } as never);
    expect(r).toMatchObject({ feeFree: false, reason: 'within_window' });
  });
  it('S4-F1-A2 past target and not live is fee-free even with no handoff date', () => {
    expect(earlyCancel({ ...base, cancelDate: '2027-06-01' })).toMatchObject({
      feeFree: true,
      owedCents: 0
    });
  });
  it('S4-F1-A3 cancelling before the target date owes the rest of the term', () => {
    const r = earlyCancel({ ...base, cancelDate: '2026-12-20' });
    expect(r).toMatchObject({
      feeFree: false,
      reason: 'within_window',
      daysPastTarget: -12
    });
  });
  it('S1-14-A6 a client already live is not fee-free', () => {
    const r = earlyCancel({
      ...base,
      goLiveAt: '2027-02-01',
      cancelDate: '2027-04-01'
    });
    expect(r).toMatchObject({ feeFree: false, reason: 'already_live' });
  });
  it('S1-14-A7 no target date means no fee-free path', () => {
    expect(earlyCancel({ ...base, targetGoLive: null, cancelDate: '2027-04-01' })).toMatchObject({
      feeFree: false,
      reason: 'no_target',
      daysPastTarget: null
    });
  });
});
describe('S1-14 term math', () => {
  it('S1-14-A8 owes the remaining months times the monthly fee', () => {
    const r = earlyCancel({ ...base, cancelDate: '2027-02-15' }); // 2 full months elapsed
    expect(r).toMatchObject({ monthsOwed: 4, owedCents: 400000 });
  });
  it('S1-14-A9 a partial month does not count as elapsed', () => {
    expect(monthsOwed('2026-12-15', 6, '2027-01-14')).toBe(6);
    expect(monthsOwed('2026-12-15', 6, '2027-01-15')).toBe(5);
  });
  it('S1-14-A10 owes nothing after the term ends', () => {
    expect(monthsOwed('2026-12-01', 6, '2027-09-01')).toBe(0);
  });
  it('S1-14-A11 missing term data returns null owed, not zero', () => {
    const r = earlyCancel({
      ...base,
      termStart: null,
      cancelDate: '2027-02-15'
    });
    expect(r).toMatchObject({
      feeFree: false,
      owedCents: null,
      reason: 'no_term'
    });
  });
  it('S1-14-A12 rejects impossible dates', () => {
    expect(() => earlyCancel({ ...base, cancelDate: '2027-02-30' })).toThrow();
  });
});
