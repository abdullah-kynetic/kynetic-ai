import { PROBLEMS as DEMO_PROBLEMS, type ProblemId } from '../demo-generator/constants';

// Problem catalog for the problem scan (Strategy/problem-signal-map.md, sections 1, 2 and 5).
// The demo generator owns the id, name and system for each problem (section 4); the scan adds the fix
// value that weights the score.

export type { ProblemId };
export { PROBLEM_IDS } from '../demo-generator/constants';

export type Strength = 'Strong' | 'Medium' | 'Weak';
export type FindingStrength = Strength | 'None';

/** Evidence weight used in the problem score. */
export const EVIDENCE_WEIGHT: Record<Strength, number> = { Strong: 1, Medium: 0.6, Weak: 0.3 };

/** Fix value per problem (section 1). P1 to P4 = 3; P5, P7, P8, P9 = 2; the rest = 1. */
export const FIX_VALUE: Record<ProblemId, number> = {
  P1: 3,
  P2: 3,
  P3: 3,
  P4: 3,
  P5: 2,
  P6: 1,
  P7: 2,
  P8: 2,
  P9: 2,
  P10: 1,
  P11: 1,
  P12: 1,
  P13: 1,
  P14: 1
};

export const problemName = (id: ProblemId) => DEMO_PROBLEMS[id].name;

export const BATCH_SIZE = 5;
/** The fit gate keeps this many businesses per metro for the scan (section 5, step 1). */
export const FIT_KEEP = 60;
export const RANK_LIST_SIZE = 30;
export const TOP_SIZE = 5;

export const NO_PROVABLE = 'no provable problem yet';

/** Rule from section 3: the line shown with every dollar estimate. */
export { ESTIMATE_DISCLAIMER } from '../demo-generator/constants';
