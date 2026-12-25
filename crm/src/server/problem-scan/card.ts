import { PROBLEMS, SYSTEM_NAMES, type SystemKey } from '../demo-generator/constants';
import { buildEstimate, type AuditInputs, type Estimate } from '../demo-generator/estimate';
import { leadSkipReason, type ProblemCard } from '../demo-generator/problem-card';
import { ESTIMATE_DISCLAIMER, NO_PROVABLE, problemName, type ProblemId } from './catalog';
import { mainAndSecond, type RankedBusiness } from './score';
import type { PageSpeedData } from './pagespeed';
import type { SiteHealthData } from './sitehealth';
import type { TechData } from './tech';
import type { UnlighthouseData } from './unlighthouse';
import type { Evidence, Finding, Findings, ScanInput, Signals } from './types';

// The problem card saved on the prospect record, and the handoff that pre-fills the Demo Generator form.

export type CardProblem = {
  id: ProblemId;
  name: string;
  system: SystemKey;
  systemName: string;
  strength: Finding['strength'];
  severity: number;
  reason: string;
  evidence: Evidence[];
  score: number;
};

/** One free site check as shown on the card: a title, a status, plain-English lines and its evidence. */
export type CardCheck = {
  key: 'pagespeed' | 'unlighthouse' | 'sitehealth' | 'tech';
  title: string;
  status: 'ok' | 'skipped' | 'unknown';
  lines: string[];
  evidence: Evidence[];
};

const yn = (v: boolean | null, yes: string, no: string, unknown = 'not checked') =>
  v === null ? unknown : v ? yes : no;

/** Builds the check sections of the card from the collector output. Pure. */
export function buildChecks(signals: Signals): CardCheck[] {
  const out: CardCheck[] = [];
  const ps = signals.pagespeed;
  if (ps) {
    const d = ps.data as Partial<PageSpeedData>;
    const lines: string[] = [];
    if (d.skipped || ps.status !== 'ok') lines.push(ps.note || 'PageSpeed check skipped.');
    else {
      lines.push(
        `Lab (a test run Google makes on a simulated phone): score ${d.performance}/100` +
          `${d.lcpS != null ? `, main content in ${d.lcpS} s` : ''}` +
          `${d.cls != null ? `, layout shift ${d.cls}` : ''}` +
          `${d.tbtMs != null ? `, blocking time ${d.tbtMs} ms` : ''}.`
      );
      const f = d.field;
      lines.push(
        f
          ? `Real visitors (Chrome data for ${f.scope === 'url' ? 'this page' : 'the whole site'}): ${f.category ?? 'no verdict'}` +
              `${f.lcpS != null ? `, main content ${f.lcpS} s` : ''}` +
              `${f.inpMs != null ? `, tap response ${f.inpMs} ms` : ''}` +
              `${f.cls != null ? `, layout shift ${f.cls}` : ''}.`
          : 'Real visitors: no real-user data (Google has too few visits to report it).'
      );
    }
    out.push({
      key: 'pagespeed',
      title: 'PageSpeed (home page, mobile)',
      status: d.skipped ? 'skipped' : ps.status === 'ok' ? 'ok' : 'unknown',
      lines,
      evidence: ps.evidence
    });
  }
  const ul = signals.unlighthouse;
  if (ul) {
    const d = ul.data as UnlighthouseData;
    const lines: string[] =
      ul.status === 'ok' && d.pages
        ? [
            `${d.pagesScanned} page(s) checked (cap ${d.maxPages}); average performance ${d.averagePerformance}/100.`,
            ...d.pages.map((p) => `${p.path}: performance ${p.performance ?? '?'}/100`)
          ]
        : [ul.note || 'Whole-site scan skipped.'];
    out.push({
      key: 'unlighthouse',
      title: 'Whole-site Lighthouse (Unlighthouse)',
      status: ul.status === 'ok' ? 'ok' : 'skipped',
      lines,
      evidence: ul.evidence
    });
  }
  const sh = signals.sitehealth;
  if (sh) {
    const h = sh.data as Partial<SiteHealthData>;
    const lines: string[] =
      sh.status === 'ok'
        ? [
            `Homepage: ${h.homepage === 'ok' ? 'answers normally' : `HTTP ${h.homepageStatus}`}${h.responseS != null ? `, ${h.responseS} s` : ''}${h.slow ? ' (slow)' : ''}.`,
            `HTTPS: ${yn(h.https ?? null, 'yes', 'no')}; certificate ${h.certValid === null || h.certValid === undefined ? 'not checked' : h.certValid ? `valid until ${h.certValidTo}${h.certIssuer ? `, issued by ${h.certIssuer}` : ''}${h.certExpiringSoon ? ' (expires soon)' : ''}` : 'not accepted by browsers'}.`,
            `http redirects to https: ${yn(h.httpRedirectsToHttps ?? null, 'yes', 'no')}.`,
            `Security headers: ${h.securityHeadersPresent?.length ?? 0} of 5 present${h.securityHeadersMissing?.length ? `; missing ${h.securityHeadersMissing.join(', ')}` : ''}.`,
            `robots.txt: ${yn(h.robotsTxt ?? null, 'found', 'missing')}; sitemap: ${yn(h.sitemap ?? null, 'found', 'missing')}.`
          ]
        : [sh.note || 'Site health not read.'];
    out.push({
      key: 'sitehealth',
      title: 'Site health',
      status: sh.status === 'ok' ? 'ok' : 'unknown',
      lines,
      evidence: sh.evidence
    });
  }
  const te = signals.tech;
  if (te) {
    const t = te.data as Partial<TechData>;
    const lines: string[] =
      te.status === 'ok'
        ? [
            `Built with: ${t.builder ?? 'could not tell'}${t.generator ? ` (generator tag: ${t.generator})` : ''}.`,
            `Booking: ${t.booking?.join(', ') || 'none seen'}. Chat: ${t.chat?.join(', ') || 'none seen'}. Analytics: ${t.analytics?.join(', ') || 'none seen'}.`,
            t.oldSigns?.length
              ? `Signs of an old build: ${t.oldSigns.join(', ')}.`
              : 'No signs of an old build.'
          ]
        : [te.note || 'Tech stack not detected.'];
    out.push({
      key: 'tech',
      title: 'Site builder and tools',
      status: te.status === 'ok' ? 'ok' : 'unknown',
      lines,
      evidence: te.evidence
    });
  }
  return out;
}

export type ScanCard = {
  scanId: string;
  scannedAt: string;
  name: string;
  website: string;
  metro: string;
  city: string;
  state: string;
  /** Null when no Strong or Medium finding exists: the business stays out of the demo batches. */
  primary: CardProblem | null;
  /** Mentioned in the Loom only when `secondInLoom` (a Weak second problem never is). */
  second: CardProblem | null;
  secondInLoom: boolean;
  headline: string;
  unknownProblems: ProblemId[];
  businessScore: number;
  sizeScore: number;
  fitScore: number;
  fitReasons: string[];
  /** Public facts the demo uses. */
  facts: Record<string, unknown>;
  /** The free site checks and their evidence. Absent on cards saved before these checks existed. */
  checks?: CardCheck[];
  /** Dollar estimate with its inputs and sources. Never a promise. */
  estimate: Estimate | null;
  /** The exact line shown with every estimate. */
  estimateLine: string;
  /** Filled in by the ranking view; the card is saved before the metro is ranked. */
  rank: number | null;
  batch: number | null;
};

function cardProblem(id: ProblemId, f: Finding, score: number): CardProblem {
  const info = PROBLEMS[id];
  return {
    id,
    name: problemName(id),
    system: info.system,
    systemName: SYSTEM_NAMES[info.system],
    strength: f.strength,
    severity: f.severity,
    reason: f.reason,
    evidence: f.evidence,
    score
  };
}

export function buildCard(args: {
  scanId: string;
  input: ScanInput;
  signals: Signals;
  findings: Findings;
  fitScore: number;
  fitReasons: string[];
  sizeScore: number;
  audit?: AuditInputs;
  now?: Date;
}): ScanCard {
  const ms = mainAndSecond(args.findings);
  const primary = ms.main ? cardProblem(ms.main, args.findings[ms.main], ms.mainScore) : null;
  const second = ms.second
    ? cardProblem(ms.second, args.findings[ms.second], ms.secondScore)
    : null;
  const rev = args.signals.reviews?.data as
    | { reviewCount?: number | null; rating?: number | null; competitors?: unknown[] }
    | undefined;
  const ps = args.signals.pagespeed?.data as
    | { performance?: number | null; lcpS?: number | null; field?: unknown }
    | undefined;
  const pf = ps?.field;
  const unknownProblems = (Object.keys(args.findings) as ProblemId[]).filter(
    (id) => args.findings[id].found === 'unknown'
  );
  return {
    scanId: args.scanId,
    scannedAt: (args.now ?? new Date()).toISOString(),
    name: args.input.name,
    website: args.input.website,
    metro: args.input.metro,
    city: args.input.city ?? '',
    state: args.input.state ?? '',
    primary,
    second,
    secondInLoom: ms.secondInLoom,
    headline: primary ? `${primary.id}: ${primary.name}` : NO_PROVABLE,
    unknownProblems,
    businessScore: ms.businessScore,
    sizeScore: args.sizeScore,
    fitScore: args.fitScore,
    fitReasons: args.fitReasons,
    facts: {
      reviewCount: rev?.reviewCount ?? args.input.reviewCount,
      rating: rev?.rating ?? args.input.rating,
      competitors: rev?.competitors ?? [],
      pagespeedMobile: ps?.performance ?? null,
      lcpSeconds: ps?.lcpS ?? null,
      pagespeedField: pf ?? null
    },
    // Without the owner's audit numbers most problems stay "Dollar estimate: not confirmed" (section 3).
    checks: buildChecks(args.signals),
    estimate: primary ? buildEstimate(primary.id, args.audit ?? {}) : null,
    estimateLine: ESTIMATE_DISCLAIMER,
    rank: null,
    batch: null
  };
}

/** Adds the metro rank to a saved card. */
export function withRank(
  card: ScanCard,
  r: Pick<RankedBusiness, 'rank' | 'batch'> | undefined
): ScanCard {
  return { ...card, rank: r?.rank ?? null, batch: r?.batch ?? null };
}

/**
 * The card as the Demo Generator's own problem card, so the generator builds the single-problem demo from the
 * scan's evidence. Null when the business cannot lead a demo.
 */
export function toDemoCard(card: ScanCard): ProblemCard | null {
  if (!card.primary) return null;
  const p = card.primary;
  const evidenceLinks = [...new Set(p.evidence.map((e) => e.url).filter(Boolean))];
  const out: ProblemCard = {
    name: card.name,
    website: card.website,
    metro: card.metro,
    city: card.city,
    state: card.state,
    rank: card.rank,
    batch: card.batch,
    mainProblem: p.id,
    mainProblemName: PROBLEMS[p.id].name,
    mainEvidence: p.reason,
    mainStrength: p.strength,
    mainEvidenceItems: p.evidence.filter((e) => e.url),
    secondProblem: card.second?.id ?? null,
    secondEvidence: card.second?.reason ?? '',
    secondStrength: card.second?.strength ?? 'Unknown',
    unknownProblems: card.unknownProblems,
    evidenceLinks,
    scores: {
      main: card.primary.score,
      second: card.second?.score ?? 0,
      business: card.businessScore,
      fit: card.fitScore
    },
    facts: card.facts,
    existingToolNote: null,
    skipReason: null,
    source: 'scan_json'
  };
  out.skipReason = leadSkipReason({ ...out, address: '' });
  return out;
}

export type DemoPrefill = {
  scanId: string;
  name: string;
  website: string;
  metro: string;
  mainProblem: ProblemId;
  secondProblem: ProblemId | null;
  /** The system checkbox for the primary problem (map section 4). */
  system: SystemKey;
  systemName: string;
  href: string;
};

export const DEMO_FORM_PATH = '/admin/demo-generator';

/**
 * Handoff: business name, website, metro and the system for the primary problem. Null when the card has no
 * primary problem (nothing provable), so the form is never pre-filled with a Weak-only guess.
 */
export function demoPrefill(card: ScanCard): DemoPrefill | null {
  if (!card.primary || card.primary.strength === 'Weak' || card.primary.strength === 'None')
    return null;
  const q = new URLSearchParams({
    scan: card.scanId,
    name: card.name,
    website: card.website,
    metro: card.metro,
    mainProblem: card.primary.id
  });
  if (card.second && card.secondInLoom) q.set('secondProblem', card.second.id);
  return {
    scanId: card.scanId,
    name: card.name,
    website: card.website,
    metro: card.metro,
    mainProblem: card.primary.id,
    secondProblem: card.second && card.secondInLoom ? card.second.id : null,
    system: card.primary.system,
    systemName: card.primary.systemName,
    href: `${DEMO_FORM_PATH}?${q.toString()}`
  };
}

const PROBLEM_ID_RE = /^P([1-9]|1[0-4])$/;

/** Reads the pre-fill back from the demo form's search params (the form fields only). */
export function readPrefill(sp: Record<string, string | string[] | undefined>): {
  scanId: string;
  name: string;
  website: string;
  metro: string;
  mainProblem: ProblemId | '';
  secondProblem: ProblemId | '';
} {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) ?? '';
  };
  const pid = (k: string) => (PROBLEM_ID_RE.test(one(k)) ? (one(k) as ProblemId) : '');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return {
    scanId: uuid.test(one('scan')) ? one('scan') : '',
    name: one('name').slice(0, 160),
    website: one('website').slice(0, 500),
    metro: one('metro').slice(0, 80),
    mainProblem: pid('mainProblem'),
    secondProblem: pid('secondProblem')
  };
}
