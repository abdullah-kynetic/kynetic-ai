import { describe, expect, it } from 'vitest';
import { driveAgent, type LoopIO, type LoopStep } from '@/server/agents/loop';
import { parseAgentAction, REPAIR_PROMPT } from '@/server/agents/protocol';
import { quoteDraftRecipe } from '@/server/agents/recipes/quote-draft';

// SPEC-4-07 section 9: the model must answer with one JSON action. A bad answer gets one repair turn.
function io(answers: string[]): LoopIO & { steps: LoopStep[]; prompts: string[] } {
  const steps: LoopStep[] = [];
  const prompts: string[] = [];
  let i = 0;
  return {
    steps,
    prompts,
    recipe: quoteDraftRecipe,
    inputs: {
      contactId: '00000000-0000-4000-8000-000000000001',
      jobDescription: 'x',
      priceList: []
    },
    transcript: [],
    state: { stepsUsed: 0, costMicros: 0, startedAtMs: 0, nextSeq: 1 },
    now: () => 0,
    knownTools: new Set(['get_contact', 'propose_quote', 'draft_message']),
    async callModel(messages) {
      prompts.push(messages.at(-1)!.content);
      const text = answers[Math.min(i, answers.length - 1)]!;
      i += 1;
      return { text, costMicros: 0, tokensIn: 1, tokensOut: 1 };
    },
    async runTool() {
      return { status: 'ok', output: {} };
    },
    async askHuman() {
      return { approvalId: 'x' };
    },
    async record(step) {
      steps.push(step);
    }
  };
}

describe('SPEC-4-07 agent output protocol', () => {
  it('SPEC-4-07-A6: malformed output gets one repair turn, then the run fails', async () => {
    const x = io(['not json at all', '{"action":"dance"}']);
    const end = await driveAgent(x);
    expect(end).toEqual({ status: 'failed', errorCode: 'bad_output' });
    expect(x.prompts).toHaveLength(2);
    expect(x.prompts[1]).toBe(REPAIR_PROMPT);
    expect(x.steps.filter((s) => s.status === 'bad_output')).toHaveLength(2);
  });

  it('SPEC-4-07-A6: a good answer after the repair turn carries on normally', async () => {
    const x = io(['oops', '{"action":"finish","output":{"ok":true},"reason":"done"}']);
    expect(await driveAgent(x)).toEqual({ status: 'done', output: { ok: true } });
  });

  it('SPEC-4-07-A6: only one JSON object with a known action parses', () => {
    expect(parseAgentAction('{"action":"tool","tool":"get_contact","args":{}}').ok).toBe(true);
    expect(parseAgentAction('Sure! {"action":"finish"}').ok).toBe(false);
    expect(parseAgentAction('{"action":"finish","extra":1}').ok).toBe(false);
    expect(parseAgentAction('[{"action":"finish"}]').ok).toBe(false);
  });
});
