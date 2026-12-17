// What the model is told about each portal tool. Kept apart from the tool code so the prompt hash
// (recipes/index.ts) can include it without importing database code.
export const AGENT_TOOL_DESCRIPTIONS: Record<string, string> = {
  get_contact: 'Read one contact of this business. args {"contactId": "<uuid>"}.',
  propose_quote:
    'Propose a draft quote for a person to approve. args {"contactId","title","lines":[{"description","quantity","unitPriceMinor"}]}. Stops the run until a person decides.',
  draft_message:
    'Draft a text or email to a contact for a person to approve. args {"contactId","channel":"sms"|"email","body","subject"?}. Never sends.'
};
