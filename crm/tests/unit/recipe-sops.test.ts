import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RECIPES, isRecipeKey } from '@/server/automations/recipe-registry';
import { HOOK_EVENTS } from '@/server/integrations/n8n';
import { MODULE_KEYS } from '@/server/modules/keys';
import { SEND_MODULES } from '@/server/service-api/messages-send';

// T4-D SOP walk test. Walks docs/saas/recipes the way a cold agent would (ICM walk test) and holds
// each recipe SOP to the code it names, so an SOP cannot drift from the portal it describes.

const ROOT = resolve(__dirname, '../../../docs/saas/recipes');
const SERVER = resolve(__dirname, '../../src/server');

/** The remodeler recipes T4-D owns (REMODELERS-NICHE-SPEC section 3, core systems). */
const REQUIRED = ['S1', 'S3', 'S4', 'S5', 'S12', 'S20'];

/** The ten fields NICHE-SYSTEMS-SPEC "Per-system spec rule" asks every recipe for. */
const RECIPE_SECTIONS = [
  'Trigger',
  'Perception inputs',
  'Reasoning step',
  'Actions and tool allow-list',
  'Feedback and error handling',
  'Human checkpoint',
  'Consent basis',
  'Evaluation set',
  'KPIs',
  'What we may tell a client'
];
const STAGES = ['01_setup', '02_trigger', '03_gate', '04_act', '05_record'];
const STAGE_SECTIONS = ['Inputs', 'Process', 'Outputs', 'Human check'];

type FrontMatter = Record<string, string | string[]>;

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

/** `[a, b]` to `['a', 'b']`; `[]` to an empty list. */
function parseList(value: string): string[] {
  const inner = value.slice(1, -1);
  return inner
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function frontMatter(text: string): FrontMatter {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return {};
  const out: FrontMatter = {};
  for (const line of match[1]!.split('\n')) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    const value = kv[2]!.trim();
    out[kv[1]!] = value.startsWith('[') ? parseList(value) : value;
  }
  return out;
}

/** Body text under each `## Heading`, up to the next heading. */
function sections(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = text.split(/^## /m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const title = (nl === -1 ? part : part.slice(0, nl)).trim();
    out.set(title, nl === -1 ? '' : part.slice(nl + 1).trim());
  }
  return out;
}

function str(fm: FrontMatter, key: string): string {
  const v = fm[key];
  return typeof v === 'string' ? v : '';
}

function list(fm: FrontMatter, key: string): string[] {
  const v = fm[key];
  return Array.isArray(v) ? v : [];
}

function serverSource(dir: string): string {
  const parts: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) parts.push(serverSource(p));
    else if (p.endsWith('.ts')) parts.push(read(p));
  }
  return parts.join('\n');
}

const recipeDirs = readdirSync(ROOT)
  .filter((n) => /^S\d+-[a-z0-9-]+$/.test(n) && statSync(join(ROOT, n)).isDirectory())
  .sort();

describe('T4-D recipe SOP walk test', () => {
  it('the workspace entry file routes to every recipe folder and to nothing missing', () => {
    const entry = read(join(ROOT, 'CONTEXT.md'));
    const listed = [...entry.matchAll(/`(S\d+-[a-z0-9-]+)\/`/g)].map((m) => m[1]!);
    expect([...new Set(listed)].sort()).toEqual(recipeDirs);
    for (const f of ['_shared/guardrails.md', '_shared/portal-contract.md']) {
      expect(existsSync(join(ROOT, f)), f).toBe(true);
    }
  });

  it('every remodeler recipe T4-D owns has a folder', () => {
    const ids = recipeDirs.map((d) => d.split('-')[0]);
    for (const id of REQUIRED) expect(ids, id).toContain(id);
  });

  for (const dir of recipeDirs) {
    const id = dir.split('-')[0]!;
    const path = join(ROOT, dir);

    describe(dir, () => {
      const text = read(join(path, 'CONTEXT.md'));
      const fm = frontMatter(text);

      it('names itself and points at the shared guardrails', () => {
        expect(str(fm, 'id')).toBe(id);
        expect(['portal', 'n8n']).toContain(str(fm, 'runs_in'));
        expect(['yes', 'partly', 'no']).toContain(str(fm, 'built'));
        expect(['true', 'false']).toContain(str(fm, 'agent'));
        expect(text).toContain('../_shared/guardrails.md');
      });

      it('fills every field the per-system rule asks for', () => {
        const body = sections(text);
        for (const s of RECIPE_SECTIONS) expect(body.get(s), `${dir}: ${s}`).toBeTruthy();
      });

      it('has every stage with an explicit contract', () => {
        for (const stage of STAGES) {
          const file = join(path, stage, 'CONTEXT.md');
          expect(existsSync(file), `${dir}/${stage}`).toBe(true);
          const body = sections(read(file));
          for (const s of STAGE_SECTIONS) expect(body.get(s), `${dir}/${stage}: ${s}`).toBeTruthy();
        }
      });

      it('has at least four test cases with unique ids', () => {
        const cases = read(join(path, 'cases.md'));
        const ids = [...cases.matchAll(/^- (S\d+-C\d+):/gm)].map((m) => m[1]!);
        expect(ids.length).toBeGreaterThanOrEqual(4);
        expect(new Set(ids).size).toBe(ids.length);
        for (const c of ids) expect(c.startsWith(`${id}-C`), c).toBe(true);
      });

      it('names only recipe keys and modules that exist in the code', () => {
        const key = str(fm, 'recipe_key');
        const moduleKey = str(fm, 'module');
        if (key !== 'none') {
          expect(isRecipeKey(key), key).toBe(true);
          if (isRecipeKey(key)) expect(moduleKey).toBe(RECIPES[key].moduleKey);
        }
        if (moduleKey !== 'none') expect(MODULE_KEYS as readonly string[]).toContain(moduleKey);
        for (const m of list(fm, 'send_modules')) {
          expect(MODULE_KEYS as readonly string[]).toContain(m);
        }
      });

      it('starts from known events and sends only through allowed modules', () => {
        const events = list(fm, 'trigger_events');
        expect(events.length).toBeGreaterThan(0);
        if (str(fm, 'runs_in') === 'n8n') {
          for (const e of events) expect(HOOK_EVENTS as readonly string[], e).toContain(e);
          for (const m of list(fm, 'send_modules')) {
            expect(SEND_MODULES as readonly string[], m).toContain(m);
          }
        } else {
          // Portal recipes may also use internal events (appointment.updated is not pushed to n8n);
          // the name must still be one the portal code uses, so a typo cannot pass.
          const source = serverSource(SERVER);
          for (const e of events) {
            const hooked = (HOOK_EVENTS as readonly string[]).includes(e);
            const known = hooked || source.includes(`'${e}'`);
            expect(known, `${dir}: unknown event ${e}`).toBe(true);
          }
        }
      });
    });
  }
});
