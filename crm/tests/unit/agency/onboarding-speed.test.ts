import { describe, it, expect } from 'vitest';
import { daysToGoLive, summarizeClients, summarizeSystems } from '@/server/agency/onboarding-speed';

describe('S1-19 onboarding speed', () => {
  it('S1-19-A1 counts calendar days from signing to go-live', () => {
    expect(daysToGoLive('2027-01-01', '2027-01-15')).toBe(14);
    expect(daysToGoLive('2027-01-01', '2027-01-01')).toBe(0);
    expect(daysToGoLive('2027-02-27', '2027-03-01')).toBe(2);
  });
  it('S1-19-A2 a missing signing or go-live date gives null, never zero', () => {
    expect(daysToGoLive(null, '2027-01-15')).toBeNull();
    expect(daysToGoLive('2027-01-01', null)).toBeNull();
    expect(daysToGoLive(null, null)).toBeNull();
  });
  it('S1-19-A3 go-live before signing is flagged invalid, not negative', () => {
    expect(daysToGoLive('2027-01-15', '2027-01-01')).toBeNull();
  });
  it('S1-19-A4 a malformed date throws', () => {
    expect(() => daysToGoLive('2027-13-01', '2027-01-01')).toThrow();
  });
  it('S1-19-A5 agency average counts only clients with both dates', () => {
    const r = summarizeClients([
      {
        tenantId: 'a',
        name: 'A',
        signedOn: '2027-01-01',
        goLiveOn: '2027-01-11'
      },
      {
        tenantId: 'b',
        name: 'B',
        signedOn: '2027-01-01',
        goLiveOn: '2027-01-21'
      },
      { tenantId: 'c', name: 'C', signedOn: '2027-01-01', goLiveOn: null },
      { tenantId: 'd', name: 'D', signedOn: null, goLiveOn: '2027-02-01' }
    ]);
    expect(r.clients.map((c) => c.days)).toEqual([10, 20, null, null]);
    expect(r.measured).toBe(2);
    expect(r.averageDays).toBe(15);
  });
  it('S1-19-A6 no measured clients gives a null average', () => {
    const r = summarizeClients([
      { tenantId: 'c', name: 'C', signedOn: '2027-01-01', goLiveOn: null }
    ]);
    expect(r.averageDays).toBeNull();
    expect(r.measured).toBe(0);
    expect(summarizeClients([]).averageDays).toBeNull();
  });
  it('S1-19-A7 the average rounds to one decimal', () => {
    const r = summarizeClients([
      {
        tenantId: 'a',
        name: 'A',
        signedOn: '2027-01-01',
        goLiveOn: '2027-01-11'
      },
      {
        tenantId: 'b',
        name: 'B',
        signedOn: '2027-01-01',
        goLiveOn: '2027-01-11'
      },
      {
        tenantId: 'c',
        name: 'C',
        signedOn: '2027-01-01',
        goLiveOn: '2027-01-12'
      }
    ]);
    expect(r.averageDays).toBe(10.3);
  });
  it('S1-19-A8 per-system days use the client signing date; not-live systems are null', () => {
    const s = summarizeSystems('2027-01-01', [
      {
        key: 'speed',
        name: 'Speed to lead',
        stage: 'live',
        liveOn: '2027-01-08'
      },
      {
        key: 'quote',
        name: 'Quote follow-up',
        stage: 'building',
        liveOn: null
      }
    ]);
    expect(s.map((x) => x.days)).toEqual([7, null]);
  });
  it('S1-19-A9 per-system days are null when the client has no signing date', () => {
    const s = summarizeSystems(null, [
      {
        key: 'speed',
        name: 'Speed to lead',
        stage: 'live',
        liveOn: '2027-01-08'
      }
    ]);
    expect(s[0].days).toBeNull();
  });
});
