// SPEC-6-06: bounce and complaint rates and the pause decision. Pure functions. Thresholds are
// proposed (OPEN Q-11) and live in code, not settings: window 7 days, minimum 200 sends.

export const WINDOW_DAYS = 7;
export const MIN_SENDS = 200;
export const THRESHOLDS = {
  warnHardBounce: 0.02,
  pauseHardBounce: 0.04,
  warnComplaint: 0.0005,
  pauseComplaint: 0.001
} as const;

export type StreamState = 'ok' | 'warning' | 'paused';
export type StreamCounts = { sent: number; hardBounced: number; complained: number };
export type Evaluation = {
  state: StreamState;
  reason: string | null;
  hardRate: number;
  complaintRate: number;
};

const RANK: Record<StreamState, number> = { ok: 0, warning: 1, paused: 2 };

export function evaluateCounts(
  c: StreamCounts,
  opts: { autopause: boolean; newDomainFirst100?: boolean }
): Evaluation {
  const hardRate = c.sent > 0 ? c.hardBounced / c.sent : 0;
  const complaintRate = c.sent > 0 ? c.complained / c.sent : 0;
  // one complaint in the first 100 sends of a new domain is a warning, whatever the sample size
  if (c.sent < MIN_SENDS) {
    if (opts.newDomainFirst100 && c.complained >= 1)
      return { state: 'warning', reason: 'complaint_on_new_domain', hardRate, complaintRate };
    return { state: 'ok', reason: null, hardRate, complaintRate };
  }
  if (hardRate >= THRESHOLDS.pauseHardBounce || complaintRate >= THRESHOLDS.pauseComplaint) {
    const reason =
      complaintRate >= THRESHOLDS.pauseComplaint ? 'complaint_rate' : 'hard_bounce_rate';
    return { state: opts.autopause ? 'paused' : 'warning', reason, hardRate, complaintRate };
  }
  if (hardRate >= THRESHOLDS.warnHardBounce || complaintRate >= THRESHOLDS.warnComplaint) {
    const reason =
      complaintRate >= THRESHOLDS.warnComplaint ? 'complaint_rate' : 'hard_bounce_rate';
    return { state: 'warning', reason, hardRate, complaintRate };
  }
  return { state: 'ok', reason: null, hardRate, complaintRate };
}

/** State only moves upward by itself. Going down is a staff resume with a note. */
export function nextState(current: StreamState, evaluated: StreamState): StreamState {
  return RANK[evaluated] > RANK[current] ? evaluated : current;
}
