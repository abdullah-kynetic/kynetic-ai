import { eq, and, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Tx } from '../db/client';
import { automations, automationTemplates, tenants } from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { moduleSatisfied } from '../modules/keys';
import { loadEnabledModules } from '../modules';
import {
  configHash,
  defaultsFor,
  isRecipeKey,
  readSchema,
  RECIPES,
  writeSchema,
  type RecipeKey
} from '../automations/recipe-registry';
import { GATE_RULES_VERSION } from '../outbound/types';
import type { ServiceContext } from '../service-auth/authenticate';
import { currentModel, recipeApprovalState } from '../agents/evals';
import { getAgentRecipe } from '../agents/recipes';
import { getEnv } from '../env';

// SPEC-4-S1-03. GET reads one recipe's validated settings for the calling client; PUT writes them with a
// version check. A recipe starts off. If the stored config no longer validates the recipe is off and no
// partial values are returned. Counsel-gated recipes stay off until KI-002 is cleared.

/** Flip to true only when counsel has cleared the wording of counsel-gated recipes (KI-002). */
export const COUNSEL_CLEARED = false;

function keyOrThrow(key: string): RecipeKey {
  if (!isRecipeKey(key)) throw new AppError('NOT_FOUND');
  return key;
}

async function load(tx: Tx, key: RecipeKey) {
  const [row] = await tx
    .select()
    .from(automations)
    .where(and(eq(automations.templateKey, key), eq(automations.kind, 'template')))
    .limit(1);
  return row ?? null;
}

/**
 * SPEC-4-09-A4. An agent recipe has no automation row: it runs when agents are on, its module is on and
 * its current version holds a live approval on a report for its current prompt hash. Read only.
 */
async function getAgentRecipeSettings(
  tx: Tx,
  svc: Pick<ServiceContext, 'tenantId'>,
  rawKey: string
) {
  const recipe = getAgentRecipe(rawKey)!;
  const modules = await loadEnabledModules({ tenantId: svc.tenantId, role: 'system' }, { tx });
  const moduleOk = moduleSatisfied(modules, { module: recipe.moduleKey });
  const state = await recipeApprovalState(tx, recipe, currentModel(recipe));
  return {
    key: recipe.key,
    kind: 'agent' as const,
    recipeVersion: recipe.version,
    enabled: getEnv().AGENTS_ENABLED && moduleOk && state.approved,
    gate: { ruleVersion: GATE_RULES_VERSION },
    agent: { approved: state.approved, evalReportId: state.evalReportId }
  };
}

export async function getRecipeSettings(
  tx: Tx,
  svc: Pick<ServiceContext, 'tenantId'>,
  rawKey: string
) {
  if (!isRecipeKey(rawKey) && getAgentRecipe(rawKey)) {
    return getAgentRecipeSettings(tx, svc, rawKey);
  }
  return getTemplateRecipeSettings(tx, svc, keyOrThrow(rawKey));
}

/** A template recipe's settings (an `automations` row). The portal settings screen reads only these. */
export async function getTemplateRecipeSettings(
  tx: Tx,
  svc: Pick<ServiceContext, 'tenantId'>,
  key: RecipeKey
) {
  const def = RECIPES[key];
  const row = await load(tx, key);
  const [tenant] = await tx
    .select({
      name: tenants.name,
      timezone: tenants.timezone,
      businessHours: tenants.businessHours
    })
    .from(tenants)
    .limit(1);
  const modules = await loadEnabledModules({ tenantId: svc.tenantId, role: 'system' }, { tx });
  const moduleOk = !def.moduleKey || moduleSatisfied(modules, { module: def.moduleKey as never });

  let settings: Record<string, unknown> = defaultsFor(key);
  let error: 'invalid_config' | undefined;
  if (row) {
    const parsed = readSchema(key).safeParse(row.config);
    if (parsed.success) settings = parsed.data;
    else error = 'invalid_config';
  }
  const blocked =
    !row?.enabled ||
    !moduleOk ||
    Boolean(error) ||
    (def.needsCounsel && !COUNSEL_CLEARED) ||
    def.agent;
  return {
    key,
    enabled: !blocked,
    ...(error ? { error } : {}),
    ...(def.needsCounsel && !COUNSEL_CLEARED ? { needsCounsel: true } : {}),
    settingsVersion: row?.configVersion ?? 1,
    configHash: row?.configHash ?? configHash(settings),
    settings: error ? defaultsFor(key) : settings,
    tenant: {
      timezone: tenant?.timezone ?? null,
      businessHours: tenant?.businessHours ?? null,
      brandName: tenant?.name ?? null,
      quietHoursNote:
        'Texts only go out inside the allowed hours. The portal decides this on every send.'
    },
    gate: { ruleVersion: GATE_RULES_VERSION },
    agent: { approved: false, evalReportId: null }
  };
}

const putSchema = z.strictObject({
  ifMatchVersion: z.number().int().min(1),
  settings: z.record(z.string(), z.unknown())
});

export async function putRecipeSettings(
  tx: Tx,
  svc: ServiceContext,
  rawKey: string,
  body: unknown
) {
  return writeRecipeSettings(tx, svc.tenantId, rawKey, body, {
    origin: 'service-api',
    actor: { type: 'automation', id: isRecipeKey(rawKey) ? rawKey : 'unknown' }
  });
}

/**
 * The one write path for recipe settings, shared by the service API and the portal screen (T4-A2): same
 * schema, same version check, same audit and event. Runs inside the caller's tenant transaction.
 */
export async function writeRecipeSettings(
  tx: Tx,
  tenantId: string,
  rawKey: string,
  body: unknown,
  by: {
    origin: 'service-api' | 'portal';
    actor: { type: 'user' | 'automation'; id?: string };
  }
) {
  const key = keyOrThrow(rawKey);
  const input = putSchema.safeParse(body);
  if (!input.success) throw new ValidationError({ body: ['invalid'] });
  const settings = writeSchema(key).safeParse(input.data.settings);
  if (!settings.success) {
    throw new ValidationError({
      settings: settings.error.issues.map((i) => `${i.path.join('.') || 'settings'}:${i.message}`)
    });
  }
  const [template] = await tx
    .select()
    .from(automationTemplates)
    .where(eq(automationTemplates.key, key))
    .limit(1);
  if (!template) throw new AppError('NOT_FOUND');

  const current = await load(tx, key);
  const currentVersion = current?.configVersion ?? 1;
  if (input.data.ifMatchVersion !== currentVersion) {
    throw new AppError('CONFLICT', {
      message: `Settings changed since you read them. Current version is ${currentVersion}.`
    });
  }
  const hash = configHash(settings.data);
  const changed = {
    configChangedAt: sql`now()`,
    configChangedBy: by.actor.type === 'user' ? (by.actor.id ?? null) : null,
    configChangedVia: by.origin
  };
  const nextVersion = current ? currentVersion + 1 : 2;
  const [row] = await tx
    .insert(automations)
    .values({
      tenantId: sql`app_tenant_id()`,
      kind: 'template',
      templateKey: key,
      name: template.label,
      enabled: false,
      config: settings.data,
      configVersion: nextVersion,
      configHash: hash,
      ...changed
    })
    .onConflictDoUpdate({
      target: [automations.tenantId, automations.templateKey],
      targetWhere: eq(automations.kind, 'template'),
      set: {
        config: settings.data,
        configVersion: nextVersion,
        configHash: hash,
        ...changed,
        updatedAt: sql`now()`
      }
    })
    .returning({ id: automations.id });
  await audit(tx, {
    action: 'automation.settings_change',
    entity: 'automation',
    entityId: row!.id,
    after: { templateKey: key, settingsVersion: nextVersion, configHash: hash }
  });
  await emitEvent(tx, {
    name: 'recipe.settings_changed',
    tenantId,
    actor: by.actor,
    payload: { origin: by.origin, recipe: key, settingsVersion: nextVersion }
  });
  return { key, settingsVersion: nextVersion, configHash: hash };
}
