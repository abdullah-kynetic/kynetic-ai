import { EXCLUDED_NAME_PATTERNS, EXCLUDED_STATES } from '../demo-generator/constants';
import {
  BATCH_SIZE,
  EVIDENCE_WEIGHT,
  FIT_KEEP,
  FIX_VALUE,
  NO_PROVABLE,
  PROBLEM_IDS,
  type ProblemId,
  type Strength
} from './catalog';
import { sizeScore, type SizeSignal } from './size';
import type { Findings, ScanInput } from './types';

// Scoring (problem-signal-map.md section 5). Port of Tools/problem-scan/score.py.
//   problem score        = severity x evidence weight (Strong 1.0, Medium 0.6, Weak 0.3) x fix value
//   main problem         = highest problem score among Strong or Medium findings. A Weak finding can never be the
//                          main problem. Ties: higher fix value, then stronger evidence, then lower number.
//   second problem       = next highest problem score, any strength; a Weak second is never mentioned in the Loom
//   business problem sc. = main + 0.25 x second
//   clarity              = business problem score / highest business problem score in the metro
//   metro rank score     = size score x clarity; batch = ceil(rank / 5)

export type ProblemScores = Partial<Record<ProblemId, number>>;

export function problemScores(findings: Findings): ProblemScores {
  const out: ProblemScores = {};
  for (const id of PROBLEM_IDS) {
    const f = findings[id];
    if (f.found === 'yes' && f.severity > 0 && f.strength !== 'None')
      out[id] = Number((f.severity * EVIDENCE_WEIGHT[f.strength] * FIX_VALUE[id]).toFixed(3));
  }
  return out;
}

export type MainAndSecond = {
  main: ProblemId | null;
  second: ProblemId | null;
  mainScore: number;
  secondScore: number;
  secondStrength: Strength | null;
  /** A Weak second problem is never mentioned in the Loom. */
  secondInLoom: boolean;
  demoEligible: boolean;
  businessScore: number;
  all: ProblemScores;
};

export function mainAndSecond(findings: Findings): MainAndSecond {
  const sc = problemScores(findings);
  const ids = (Object.keys(sc) as ProblemId[]).toSorted(
    (a, b) =>
      sc[b]! - sc[a]! ||
      FIX_VALUE[b] - FIX_VALUE[a] ||
      EVIDENCE_WEIGHT[findings[b].strength as Strength] -
        EVIDENCE_WEIGHT[findings[a].strength as Strength] ||
      Number(a.slice(1)) - Number(b.slice(1))
  );
  const main =
    ids.find((id) => findings[id].strength === 'Strong' || findings[id].strength === 'Medium') ??
    null;
  const second = main ? (ids.find((id) => id !== main) ?? null) : null;
  const mainScore = main ? sc[main]! : 0;
  const secondScore = second ? sc[second]! : 0;
  const secondStrength = second ? (findings[second].strength as Strength) : null;
  return {
    main,
    second,
    mainScore,
    secondScore,
    secondStrength,
    secondInLoom: secondStrength === 'Strong' || secondStrength === 'Medium',
    demoEligible: main !== null,
    businessScore: main ? Number((mainScore + 0.25 * secondScore).toFixed(3)) : 0,
    all: sc
  };
}

// ---------------- fit gate and Stage A fit rubric ----------------

export const METRO_CITIES: Record<string, Set<string>> = {
  dfw: new Set(
    'dallas,fort worth,plano,frisco,mckinney,allen,irving,garland,arlington,richardson,carrollton,lewisville,denton,grapevine,southlake,colleyville,keller,flower mound,addison,the colony,rockwall,mesquite,grand prairie,coppell,prosper,wylie,euless,bedford,hurst,north richland hills,highland park,university park,farmers branch,desoto,duncanville,cedar hill,burleson,weatherford,little elm,murphy,sachse'.split(
      ','
    )
  )
};
const AFFLUENT = new Set(
  'plano,frisco,southlake,highland park,university park,irving,las colinas,mckinney,colleyville,keller,richardson,grapevine,prosper,flower mound,coppell,westlake,trophy club,allen'.split(
    ','
  )
);
const CHAIN_RE =
  /statewide|home\s*depot|lowe'?s|handyman\s+connection|mr\.?\s+handyman|bath\s+fitter|re-?bath|renewal\s+by\s+andersen|power\s+home|abc\s+seamless|window\s+world|pella|sears\b|angi\b|1-800|five\s+star\s+bath|america'?s\s+(first|best)|closets?\s+by|kitchen\s+tune-?up|budget\s+blinds|bath\s+planet|american\s+(home\s+)?shield|stanley\s+steemer/i;
const REMODEL_CORE =
  /kitchen|bath|whole[\s-]*home|home\s+addition|room\s+addition|remodel|renovat/i;
const HIGH_TICKET =
  /roof|siding|window|foundation|pool|deck|patio|basement|addition|flooring|general\s+contractor|design[\s-]*build|painting|restoration/i;
const ADJACENT_ONLY = /handyman|painter|water\s+damage|cleaning|lawn|pest|junk|moving/i;
const FL_OK_RE = /,\s*(FL|OK)\b|\bflorida\b|\boklahoma\b/i;

/** Hard exclusions that never depend on a score: FL and OK, and AM-1 Roofing. */
export function hardExclusion(i: Pick<ScanInput, 'name' | 'state' | 'address'>): string | null {
  const state = (i.state ?? '').trim().toUpperCase();
  if ((EXCLUDED_STATES as readonly string[]).includes(state))
    return `Business is in ${state} (not allowed)`;
  if (FL_OK_RE.test(i.address ?? '')) return 'Business address is in FL or OK (not allowed)';
  if (EXCLUDED_NAME_PATTERNS.some((p) => p.test(i.name))) return 'AM-1 Roofing is never a prospect';
  return null;
}

/** Stage A fit gate. Returns the reasons the business fails it (empty = passes). */
export function fitGateReasons(i: ScanInput, metro: string): string[] {
  const why: string[] = [];
  const city = (i.city ?? '').toLowerCase();
  const rm = i.metro.trim().toLowerCase();
  if (rm && rm !== metro.toLowerCase()) why.push('metro mismatch');
  else if (
    !rm &&
    city &&
    METRO_CITIES[metro.toLowerCase()] &&
    !METRO_CITIES[metro.toLowerCase()].has(city)
  )
    why.push('city not in metro');
  const hard = hardExclusion(i);
  if (hard) why.push(hard);
  if (CHAIN_RE.test(i.name)) why.push('chain or franchise name');
  if ((i.reviewCount ?? 0) > 600) why.push('over 600 reviews (likely chain or large)');
  const cat = i.category ?? '';
  if (
    cat &&
    (!(REMODEL_CORE.test(cat) || HIGH_TICKET.test(cat) || REMODEL_CORE.test(i.name)) ||
      (ADJACENT_ONLY.test(cat) && !REMODEL_CORE.test(cat + i.name)))
  )
    why.push('not remodeling or high-ticket home service');
  if (!i.website.trim()) why.push('no website');
  if ((i.reviewCount ?? 0) < 15) why.push('review_count < 15');
  if ((i.rating ?? 0) < 4.2) why.push('rating < 4.2');
  return why;
}

/** Stage A rubric, 0 to 100. */
export function fitScore(i: ScanInput & { email?: string; ownerName?: string }): number {
  const n = i.reviewCount ?? 0;
  const reviews =
    n >= 15 && n <= 24
      ? 12
      : n <= 150 && n >= 25
        ? 20
        : n >= 151 && n <= 350
          ? 25
          : n >= 351 && n <= 600
            ? 15
            : 0;
  const cat = `${i.category ?? ''} ${i.name}`;
  const category = /kitchen|bath|whole[\s-]*home|addition/i.test(cat)
    ? 20
    : /remodel|renovat/i.test(cat)
      ? 15
      : 5;
  const r = i.rating ?? 0;
  const rep = r >= 4.7 ? 15 : r >= 4.4 ? 10 : r >= 4.2 ? 5 : 0;
  const reach = (i.phoneLineType === 'mobile' ? 15 : 0) + (i.email || i.ownerName ? 5 : 0);
  const zip = AFFLUENT.has((i.city ?? '').toLowerCase()) ? 20 : 0;
  return reviews + category + rep + reach + zip;
}

// ---------------- ranking ----------------

export type ScoredBusiness = {
  id: string;
  name: string;
  /** Stage A result. A business that fails the gate is listed but never ranked. */
  fitPassed: boolean;
  fitScore: number;
  findings: Findings;
  sizeSignals: Partial<Record<SizeSignal, number | null>>;
};

export type RankedBusiness = {
  id: string;
  name: string;
  rank: number | null;
  batch: number | null;
  mainProblem: ProblemId | typeof NO_PROVABLE;
  secondProblem: ProblemId | null;
  secondInLoom: boolean;
  mainScore: number;
  secondScore: number;
  businessScore: number;
  sizeScore: number;
  sizeSignalsUsed: SizeSignal[];
  clarity: number;
  metroRankScore: number;
  demoEligible: boolean;
  fitPassed: boolean;
  fitScore: number;
};

export const batchOf = (rank: number, size = BATCH_SIZE) => Math.floor((rank - 1) / size) + 1;

/**
 * Ranks one metro. Only businesses that pass the fit gate (the top FIT_KEEP by fit score) and have a Strong or
 * Medium main problem are ranked and batched. Everything else keeps rank and batch empty, listed after.
 */
export function rankMetro(entries: ScoredBusiness[], keep = FIT_KEEP): RankedBusiness[] {
  const gated = entries
    .filter((e) => e.fitPassed)
    .toSorted((a, b) => b.fitScore - a.fitScore || a.name.localeCompare(b.name))
    .slice(0, keep);
  const kept = new Set(gated.map((e) => e.id));
  const rows: RankedBusiness[] = entries.map((e) => {
    const ms = mainAndSecond(e.findings);
    const sz = sizeScore(e.sizeSignals);
    return {
      id: e.id,
      name: e.name,
      rank: null,
      batch: null,
      mainProblem: ms.main ?? NO_PROVABLE,
      secondProblem: ms.second,
      secondInLoom: ms.secondInLoom,
      mainScore: ms.mainScore,
      secondScore: ms.secondScore,
      businessScore: ms.businessScore,
      sizeScore: sz.score,
      sizeSignalsUsed: sz.used,
      clarity: 0,
      metroRankScore: 0,
      demoEligible: ms.demoEligible && kept.has(e.id),
      fitPassed: e.fitPassed,
      fitScore: e.fitScore
    };
  });
  const elig = rows.filter((r) => r.demoEligible);
  const top = Math.max(0, ...elig.map((r) => r.businessScore));
  for (const r of elig) {
    r.clarity = top ? Number((r.businessScore / top).toFixed(4)) : 0;
    r.metroRankScore = Number((r.sizeScore * r.clarity).toFixed(4));
  }
  elig.sort(
    (a, b) =>
      b.metroRankScore - a.metroRankScore ||
      b.businessScore - a.businessScore ||
      b.sizeScore - a.sizeScore ||
      a.name.localeCompare(b.name)
  );
  elig.forEach((r, i) => {
    r.rank = i + 1;
    r.batch = batchOf(i + 1);
  });
  const rest = rows
    .filter((r) => !r.demoEligible)
    .toSorted((a, b) => b.sizeScore - a.sizeScore || a.name.localeCompare(b.name));
  return [...elig, ...rest];
}
