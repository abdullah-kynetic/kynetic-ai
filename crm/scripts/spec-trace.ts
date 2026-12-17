// P0-04 and T0-T. Links acceptance ids to test titles. Usage: bun scripts/spec-trace.ts
//
// An acceptance id is the first cell of a table row, or the start of a list item, in a spec (a file
// under docs/saas with a "Spec id:" header) or in a phase doc (docs/saas/PHASE-<n>-*.md). A bare
// `A<k>` row in a spec is read as `<spec id>-A<k>`. A test covers an id when an it/test/describe
// title names it (unit and integration `*.test.ts`, Playwright `*.spec.ts`; skipped tests do not
// count). Inside one title, a bare `A<k>` after a full id belongs to that id's spec, so
// 'SPEC-2-11-A1/A2 ...' covers A1 and A2.
//
// Fails when:
// 1. a test names an id no doc defines;
// 2. a spec marked built or verified has an acceptance id with no test;
// 3. a Phase 0 id (P0-A<k>) has no test and is not in docs/saas/TRACE-PENDING.txt;
// 4. a Phase 1 to 7 acceptance id has no test and is not in that phase's pending list
//    (docs/saas/specs/phase-<n>/TRACE-PENDING.txt, one section per spec);
// 5. a pending entry is stale: it now has a test, it is not an acceptance id of that phase, it is
//    listed twice, or it sits under another spec's section.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ANY_ID = /\b(?:SPEC-[A-Z0-9]+(?:-[A-Z0-9]+)*?-A\d+|P0-A\d+)\b/g;
const PHASES = [1, 2, 3, 4, 5, 6, 7];

function files(dir: string, test: (p: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === "node_modules" || n === ".next") return [];
    return statSync(p).isDirectory() ? files(p, test) : test(p) ? [p] : [];
  });
}

/** Ids a test title names, with `A<k>` shorthand expanded against the last full id. */
export function idsInTitle(title: string): string[] {
  const out: string[] = [];
  let prefix = "";
  const re =
    /\b(SPEC-[A-Z0-9]+(?:-[A-Z0-9]+)*?|P0)-(A\d+)\b|(?<![\w-])(A\d+)\b/g;
  for (const m of title.matchAll(re)) {
    if (m[1]) {
      prefix = m[1];
      out.push(`${m[1]}-${m[2]}`);
    } else if (prefix) {
      out.push(`${prefix}-${m[3]}`);
    }
  }
  return out;
}

/** Titles of tests that run: it/test/describe, plus .only/.concurrent/.sequential/.serial. */
export function testTitles(source: string): string[] {
  const re =
    /\b(?:it|test|describe)(?:\.(?:only|concurrent|sequential|serial))?\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
  return [...source.matchAll(re)].map((m) => m[2]);
}

type Spec = { phase: number; file: string; ids: Set<string> };

/** Acceptance ids at the start of a table row or list item. `bareAs` expands `| A<k> |` rows. */
function acceptanceIds(text: string, bareAs?: string): string[] {
  const ids: string[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(
      /^\s*(\||[-*]|\d+\.)\s*\**((?:SPEC-[A-Z0-9]+(?:-[A-Z0-9]+)*?-)?A\d+)\b/,
    );
    if (!m) continue;
    if (m[2].startsWith("SPEC-")) ids.push(m[2]);
    else if (bareAs && m[1] === "|") ids.push(`${bareAs}-${m[2]}`);
  }
  return ids;
}

const specOf = (id: string) => id.replace(/-A\d+$/, "");

/** Phase 1 to 7 specs and their acceptance ids, from spec files and phase docs. */
export function phaseSpecs(docsDir: string): Map<string, Spec> {
  const specs = new Map<string, Spec>();
  const add = (spec: string, phase: number, file: string, id: string) => {
    const s = specs.get(spec) ?? { phase, file, ids: new Set<string>() };
    s.ids.add(id);
    specs.set(spec, s);
  };
  for (const f of files(docsDir, (p) => p.endsWith(".md"))) {
    const text = readFileSync(f, "utf8");
    const rel = relative(docsDir, f);
    const header = text.match(/Spec id:\s*(SPEC-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/);
    const phase = Number(text.match(/^Phase:\s*(\d)/m)?.[1]);
    if (header && PHASES.includes(phase)) {
      for (const id of acceptanceIds(text, header[1]))
        add(specOf(id), phase, rel, id);
      const own = specs.get(header[1]);
      if (own) Object.assign(own, { phase, file: rel });
      continue;
    }
    const doc = rel.match(/^PHASE-(\d)-/);
    if (doc && PHASES.includes(Number(doc[1]))) {
      for (const id of acceptanceIds(text)) {
        if (!specs.has(specOf(id))) add(specOf(id), Number(doc[1]), rel, id);
        else specs.get(specOf(id))!.ids.add(id);
      }
    }
  }
  return specs;
}

type Pending = { id: string; section: string; line: number }[];

function readPending(file: string): Pending {
  if (!existsSync(file)) return [];
  let section = "";
  const out: Pending = [];
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((raw, i) => {
      const l = raw.trim();
      const head = l.match(/^#+\s*(SPEC-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/);
      if (head) section = head[1];
      if (!l || l.startsWith("#")) return;
      out.push({ id: l.split(/\s+/)[0], section, line: i + 1 });
    });
  return out;
}

export type TraceInput = {
  docsDir: string;
  testsDir: string;
  pendingFile: string;
};

export const phasePendingFile = (docsDir: string, phase: number) =>
  join(docsDir, "specs", `phase-${phase}`, "TRACE-PENDING.txt");

export function collectTested(testsDir: string): Map<string, string> {
  const tested = new Map<string, string>();
  for (const f of files(testsDir, (p) => /\.(test|spec)\.tsx?$/.test(p))) {
    for (const title of testTitles(readFileSync(f, "utf8"))) {
      for (const id of idsInTitle(title))
        if (!tested.has(id)) tested.set(id, relative(testsDir, f));
    }
  }
  return tested;
}

export function traceSpecs({
  docsDir,
  testsDir,
  pendingFile,
}: TraceInput): string[] {
  const problems: string[] = [];
  const defined = new Set<string>();
  const builtIds = new Map<string, string>();
  for (const f of files(docsDir, (p) => p.endsWith(".md"))) {
    const text = readFileSync(f, "utf8");
    const ids = text.match(ANY_ID) ?? [];
    for (const id of ids) defined.add(id);
    if (/Status:\s*(built|verified)\b/i.test(text)) {
      for (const id of ids) builtIds.set(id, relative(docsDir, f));
    }
  }
  const specs = phaseSpecs(docsDir);
  for (const spec of specs.values()) for (const id of spec.ids) defined.add(id);
  const tested = collectTested(testsDir);
  for (const [id, file] of tested) {
    if (!defined.has(id))
      problems.push(`test names unknown id ${id} (${file})`);
  }
  for (const [id, spec] of builtIds) {
    if (!tested.has(id))
      problems.push(
        `${id} has no test but ${spec} is marked built or verified`,
      );
  }

  // Phase 0.
  const p0 = readPending(pendingFile);
  const p0Ids = new Set(p0.map((p) => p.id));
  for (const id of defined) {
    if (id.startsWith("P0-A") && !tested.has(id) && !p0Ids.has(id)) {
      problems.push(`${id} has no test and is not in TRACE-PENDING.txt`);
    }
  }
  for (const { id } of p0) {
    if (!defined.has(id))
      problems.push(`pending ${id} is not defined in any spec`);
    else if (tested.has(id))
      problems.push(
        `pending ${id} now has a test: remove it from TRACE-PENDING.txt`,
      );
  }

  // Phases 1 to 7.
  for (const phase of PHASES) {
    const list = `specs/phase-${phase}/TRACE-PENDING.txt`;
    const pending = readPending(phasePendingFile(docsDir, phase));
    const seen = new Set<string>();
    for (const { id, section, line } of pending) {
      const spec = specs.get(specOf(id));
      if (seen.has(id))
        problems.push(`pending ${id} is listed twice in ${list}`);
      else if (!spec || spec.phase !== phase || !spec.ids.has(id)) {
        problems.push(
          `pending ${id} in ${list} is not a Phase ${phase} acceptance id`,
        );
      } else if (tested.has(id)) {
        problems.push(
          `pending ${id} now has a test (${tested.get(id)}): remove it from ${list}`,
        );
      } else if (section !== specOf(id)) {
        problems.push(
          `pending ${id} sits outside its spec's section in ${list} (line ${line})`,
        );
      }
      seen.add(id);
    }
    for (const [, spec] of specs) {
      if (spec.phase !== phase) continue;
      for (const id of spec.ids) {
        if (!tested.has(id) && !seen.has(id))
          problems.push(`${id} has no test and is not in ${list}`);
      }
    }
  }
  return problems;
}

/** Per phase: acceptance ids, how many a test names, how many are pending. */
export function traceSummary({ docsDir, testsDir }: TraceInput) {
  const tested = collectTested(testsDir);
  const specs = phaseSpecs(docsDir);
  return PHASES.map((phase) => {
    const ids = [...specs.values()]
      .filter((s) => s.phase === phase)
      .flatMap((s) => [...s.ids]);
    const covered = ids.filter((id) => tested.has(id)).length;
    return {
      phase,
      ids: ids.length,
      tested: covered,
      pending: ids.length - covered,
    };
  });
}

export const DEFAULTS: TraceInput = {
  docsDir: resolve(__dirname, "../../docs/saas"),
  testsDir: resolve(__dirname, "../tests"),
  pendingFile: resolve(__dirname, "../../docs/saas/TRACE-PENDING.txt"),
};

if (import.meta.main) {
  const problems = traceSpecs(DEFAULTS);
  for (const p of problems) console.error(`spec-trace: ${p}`);
  for (const s of traceSummary(DEFAULTS)) {
    console.log(
      `spec-trace: phase ${s.phase}: ${s.ids} ids, ${s.tested} tested, ${s.pending} pending`,
    );
  }
  console.log(
    problems.length
      ? `spec-trace: ${problems.length} problem(s)`
      : "spec-trace: ok",
  );
  process.exit(problems.length ? 1 : 0);
}
