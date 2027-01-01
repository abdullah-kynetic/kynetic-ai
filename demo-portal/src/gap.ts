/** Missed-lead calculator. Conservative, explainable assumptions, always shown to the visitor. */
export const ASSUMPTIONS = { low: 0.01, high: 0.03 }

export interface GapInput {
  missedCallsPerMonth: number
  stalledQuotesPerMonth: number
  avgJobValue: number
}
export function gapCalc(i: GapInput): { low: number; high: number; leadsPerYear: number } {
  const clamp = (n: number) => (Number.isFinite(n) ? Math.min(Math.max(n, 0), 10_000_000) : 0)
  const leads = (clamp(i.missedCallsPerMonth) + clamp(i.stalledQuotesPerMonth)) * 12
  const v = clamp(i.avgJobValue)
  return {
    leadsPerYear: leads,
    low: Math.round((leads * ASSUMPTIONS.low * v) / 1000) * 1000,
    high: Math.round((leads * ASSUMPTIONS.high * v) / 1000) * 1000,
  }
}
