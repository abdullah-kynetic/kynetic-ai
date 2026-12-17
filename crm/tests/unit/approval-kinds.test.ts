import { describe, expect, it } from 'vitest';
import { MANDATORY_KINDS } from '@/server/approvals';
import { AGENT_RECIPES } from '@/server/agents/recipes';
import { validateRecipe } from '@/server/agents/recipes/validate';
import { quoteDraftRecipe } from '@/server/agents/recipes/quote-draft';

describe('SPEC-4-08 mandatory checkpoint kinds', () => {
  it('SPEC-4-08-A4: no shipped recipe manifest marks a mandatory kind as no checkpoint', () => {
    for (const recipe of Object.values(AGENT_RECIPES)) {
      expect(validateRecipe(recipe), recipe.key).toEqual([]);
      for (const k of MANDATORY_KINDS)
        expect(recipe.checkpoints[k], `${recipe.key} ${k}`).toBe('always');
    }
  });

  it('SPEC-4-08-A4: a planted manifest that skips a mandatory checkpoint is invalid', () => {
    for (const k of MANDATORY_KINDS) {
      const planted = {
        ...quoteDraftRecipe,
        checkpoints: { ...quoteDraftRecipe.checkpoints, [k]: 'none' as const }
      };
      expect(validateRecipe(planted)).toContain(`checkpoint_${k}_required`);
    }
    // `other` is the one kind a recipe may decide on.
    const other = {
      ...quoteDraftRecipe,
      checkpoints: { ...quoteDraftRecipe.checkpoints, other: 'none' as const }
    };
    expect(validateRecipe(other)).toEqual([]);
  });

  it('SPEC-4-07 manifest: a tool the portal does not have is invalid', () => {
    const planted = {
      ...quoteDraftRecipe,
      allowedTools: [...quoteDraftRecipe.allowedTools, 'send_sms']
    };
    expect(validateRecipe(planted)).toContain('unknown_tool_send_sms');
  });
});
