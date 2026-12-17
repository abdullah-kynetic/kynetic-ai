import { and, eq, inArray } from 'drizzle-orm';
import type { Actor } from '../auth';
import { can } from '../auth/permissions';
import type { Db } from '../db/client';
import { loadEnabledModules } from '../modules';
import { moduleSatisfied } from '../modules/keys';
import { automations, automationTemplates, memberships, users } from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { getTemplateRecipeSettings, writeRecipeSettings } from '../service-api/recipes';
import { withTenant, type TenantContextInput } from '../tenancy';
import {
  isRecipeKey,
  RECIPE_KEYS,
  RECIPES,
  recipeFields,
  type RecipeField,
  type RecipeKey
} from './recipe-registry';

// T4-A2 (SPEC-4-S1-03 section 10). The portal screen for one client's recipe settings: a form built from
// the registry schema, the version and who changed it last, and the states the spec lists. Writes go
// through the same path as the service API (schema, version check, audit, event).

export type RecipeSettingsView = {
  key: RecipeKey;
  label: string;
  fields: RecipeField[];
  settings: Record<string, unknown>;
  settingsVersion: number;
  /** The stored settings no longer fit the schema: the recipe is off until someone saves again. */
  invalidConfig: boolean;
  moduleKey: string | null;
  moduleOff: boolean;
  needsCounsel: boolean;
  /** Nothing saved yet: the form shows the defaults. */
  configured: boolean;
  lastChange: { at: string; by: string } | null;
};

export type RecipeSettingsScreen = {
  canEdit: boolean;
  /** Test sends stay off while providers are stubbed; the screen says why. */
  testSendBlockedReason: string | null;
  recipes: RecipeSettingsView[];
};

type Opts = { db?: Db; providerMode?: string };

function testSendReason(providerMode: string): string | null {
  return providerMode === 'stub'
    ? 'Test sends are off while the portal runs in test mode. Nothing reaches a real phone.'
    : 'Test sends are off until Kynetic turns on outbound sending for this account.';
}

export async function getRecipeSettingsScreen(
  ctx: TenantContextInput,
  actor: Actor,
  opts: Opts = {}
): Promise<RecipeSettingsScreen> {
  const canEdit = can(actor, 'automations.toggle', ctx.tenantId);
  const providerMode = opts.providerMode ?? getEnv().PROVIDER_MODE;
  const recipes = await withTenant(
    ctx,
    async (tx) => {
      const templates = await tx
        .select({ key: automationTemplates.key, label: automationTemplates.label })
        .from(automationTemplates)
        .where(inArray(automationTemplates.key, RECIPE_KEYS));
      const labels = new Map(templates.map((t) => [t.key, t.label]));
      const rows = await tx
        .select({
          key: automations.templateKey,
          at: automations.configChangedAt,
          by: automations.configChangedBy,
          via: automations.configChangedVia
        })
        .from(automations)
        .where(
          and(eq(automations.kind, 'template'), inArray(automations.templateKey, RECIPE_KEYS))
        );
      const changed = new Map(rows.map((r) => [r.key, r]));
      const userIds = [...new Set(rows.map((r) => r.by).filter((v): v is string => Boolean(v)))];
      const names = new Map(
        userIds.length
          ? (
              await tx
                .select({ id: users.id, name: users.name, email: users.email })
                .from(memberships)
                .innerJoin(users, eq(users.id, memberships.userId))
                .where(inArray(memberships.userId, userIds))
            ).map((u) => [u.id, u.name ?? u.email])
          : []
      );
      const modules = await loadEnabledModules({ tenantId: ctx.tenantId, role: 'system' }, { tx });
      const out: RecipeSettingsView[] = [];
      for (const key of RECIPE_KEYS) {
        const view = await getTemplateRecipeSettings(tx, { tenantId: ctx.tenantId }, key);
        const row = changed.get(key);
        const by =
          row?.via === 'service-api'
            ? 'Kynetic (service API)'
            : row?.by
              ? (names.get(row.by) ?? 'A former team member')
              : 'Kynetic';
        const moduleKey = RECIPES[key].moduleKey;
        out.push({
          key,
          label: labels.get(key) ?? key,
          fields: recipeFields(key),
          settings: view.settings,
          settingsVersion: view.settingsVersion,
          invalidConfig: view.error === 'invalid_config',
          moduleKey,
          moduleOff:
            Boolean(moduleKey) && !moduleSatisfied(modules, { module: moduleKey as never }),
          needsCounsel: Boolean(view.needsCounsel),
          configured: view.settingsVersion > 1 || Boolean(row?.at),
          lastChange: row?.at ? { at: row.at, by } : null
        });
      }
      return out;
    },
    { db: opts.db }
  );
  return { canEdit, testSendBlockedReason: testSendReason(providerMode), recipes };
}

/** Reads the posted form into typed values; numbers stay numbers, a blank number is left out. */
export function readRecipeForm(key: RecipeKey, form: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of recipeFields(key)) {
    const raw = form.get(f.name);
    if (raw === null) continue;
    const text = String(raw);
    if (f.kind === 'number') {
      if (text.trim() === '') continue;
      out[f.name] = Number(text);
    } else {
      out[f.name] = text;
    }
  }
  return out;
}

export async function saveRecipeSettingsFromPortal(
  ctx: TenantContextInput,
  actor: Actor,
  rawKey: string,
  input: { settings: Record<string, unknown>; ifMatchVersion: number },
  opts: Opts = {}
) {
  if (!can(actor, 'automations.toggle', ctx.tenantId)) throw new AppError('FORBIDDEN');
  if (!isRecipeKey(rawKey)) throw new AppError('NOT_FOUND');
  return withTenant(
    ctx,
    (tx) =>
      writeRecipeSettings(
        tx,
        ctx.tenantId,
        rawKey,
        { ifMatchVersion: input.ifMatchVersion, settings: input.settings },
        { origin: 'portal', actor: { type: 'user', id: ctx.userId } }
      ),
    { db: opts.db }
  );
}
