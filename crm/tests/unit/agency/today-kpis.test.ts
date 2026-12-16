import { describe, expect, it } from 'vitest';
import { agencyKpiTiles, computeAgencyKpis, type AgencyKpiInput } from '@/server/agency/today-kpis';

// Fixtures only. Wednesday 2026-12-16 noon Pacific.
const now = new Date('2026-12-16T20:00:00Z');
const base: AgencyKpiInput = {
  now,
  contracts: [],
  calls: [],
  auditBookings: [],
  deals: [],
  terms: [],
  revenue: [],
  atRiskClients: 0
};

describe('agency Today KPIs (DN-17)', () => {
  it('T1-F-A1 returns zeros and null rates with no data, never invented numbers', () => {
    const k = computeAgencyKpis(base);
    expect(k.signedThisWeek).toBe(0);
    expect(k.auditToProposal.rate).toBeNull();
    expect(k.proposalToSigned.rate).toBeNull();
    expect(k.mrrCents).toBe(0);
    expect(k.cashCollectedMonthCents).toBe(0);
    expect(agencyKpiTiles(k)[2]!.value).toBe('No data yet');
  });

  it('T1-F-A2 counts signed contracts in the last 7 Pacific days only', () => {
    const k = computeAgencyKpis({
      ...base,
      contracts: [
        { status: 'signed', signedOn: '2026-12-16' },
        { status: 'signed', signedOn: '2026-12-10' },
        { status: 'signed', signedOn: '2026-12-09' },
        { status: 'sent', signedOn: null },
        { status: 'void', signedOn: '2026-12-15' }
      ]
    });
    expect(k.signedThisWeek).toBe(2);
  });

  it('SPEC-2-11-A9 counts audit bookings made in the last 7 days, next to calls logged', () => {
    const k = computeAgencyKpis({
      ...base,
      auditBookings: [{ createdAt: '2026-12-15T18:00:00Z' }, { createdAt: '2026-12-01T18:00:00Z' }],
      calls: [
        { outcome: 'interested', loggedAt: '2026-12-15T18:00:00Z' },
        { outcome: 'no_answer', loggedAt: '2026-12-14T18:00:00Z' },
        { outcome: 'interested', loggedAt: '2026-12-01T18:00:00Z' }
      ]
    });
    expect(k.callsToAuditBooked).toEqual({ booked: 1, calls: 2 });
  });

  it('T1-F-A4 computes audit to proposal and proposal to signed from deal stages', () => {
    const k = computeAgencyKpis({
      ...base,
      deals: [
        { dealId: 'a', stageName: 'Contacted' },
        { dealId: 'b', stageName: 'Interested' },
        { dealId: 'c', stageName: 'Proposal Sent' },
        { dealId: 'd', stageName: 'Won' },
        { dealId: 'e', stageName: 'New' },
        { dealId: 'f', stageName: 'Lost' }
      ]
    });
    expect(k.auditToProposal).toEqual({ numerator: 2, denominator: 4, rate: 0.5 });
    expect(k.proposalToSigned).toEqual({ numerator: 1, denominator: 2, rate: 0.5 });
  });

  it('T1-F-A5 sums MRR from won deals only and cash from this Pacific month only', () => {
    const k = computeAgencyKpis({
      ...base,
      deals: [
        { dealId: 'w1', stageName: 'Won' },
        { dealId: 'w2', stageName: 'Won' },
        { dealId: 'p1', stageName: 'Proposal Sent' }
      ],
      terms: [
        { dealId: 'w1', monthlyCents: 100_000 },
        { dealId: 'w2', monthlyCents: null },
        { dealId: 'p1', monthlyCents: 999_900 }
      ],
      revenue: [
        { receivedOn: '2026-12-02', cents: 50_000 },
        { receivedOn: '2026-11-30', cents: 77_700 }
      ]
    });
    expect(k.mrrCents).toBe(100_000);
    expect(k.cashCollectedMonthCents).toBe(50_000);
  });

  it('T1-F-A6 passes clients at risk through and flags the tile', () => {
    const tiles = agencyKpiTiles(computeAgencyKpis({ ...base, atRiskClients: 2 }));
    expect(tiles).toHaveLength(7);
    expect(tiles[6]).toMatchObject({ label: 'Clients at risk', value: '2', attention: true });
  });
});
