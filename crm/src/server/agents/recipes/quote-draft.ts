import { z } from 'zod';
import type { AgentRecipe } from './types';

// The first agent recipe: turn a short job description into a draft quote for a person to approve.
// The quote and any covering message wait for a person (money and first message are mandatory kinds).

export const quoteDraftRecipe: AgentRecipe = {
  key: 'quote_draft',
  version: 1,
  label: 'Draft a quote',
  task: 'agent_quote_draft',
  moduleKey: 'quotes',
  systemPrompt: [
    'You help a home-services business prepare a draft quote for a customer.',
    'Read the job description and the contact. Propose line items only from the price list in the inputs;',
    'if an item has no listed price, leave it out and say so in the reason. Then call propose_quote.',
    'A person reviews every quote and message before anything reaches the customer.'
  ].join(' '),
  inputSchema: z.strictObject({
    contactId: z.uuid(),
    jobDescription: z.string().min(1).max(2000),
    priceList: z
      .array(
        z.strictObject({
          item: z.string().min(1).max(200),
          unitPriceMinor: z.number().int().min(0)
        })
      )
      .max(50)
      .default([])
  }),
  perception: ['contactId', 'jobDescription', 'priceList'],
  allowedTools: ['get_contact', 'propose_quote', 'draft_message'],
  maxSteps: 6,
  maxCostMicros: 200_000,
  timeoutMs: 120_000,
  checkpoints: {
    money: 'always',
    legal: 'always',
    licensed: 'always',
    first_message: 'always',
    other: 'always'
  },
  evalSet: { file: 'agent-quote-draft.json', setVersion: 1 }
};
