// SPEC-4-07 section 10: agent runs in plain words. Cost is shown in dollars, never tokens.

export const RUN_STATUS_LABEL: Record<string, string> = {
  running: 'Working',
  awaiting_approval: 'Waiting for approval',
  done: 'Done',
  failed: 'Stopped',
  cancelled: 'Cancelled',
  capped: 'AI allowance used',
  timed_out: 'Took too long'
};

export const RUN_STATUS_TONE: Record<string, 'neutral' | 'info' | 'warning' | 'success' | 'error'> =
  {
    running: 'info',
    awaiting_approval: 'warning',
    done: 'success',
    failed: 'error',
    cancelled: 'neutral',
    capped: 'warning',
    timed_out: 'error'
  };

const FAILURE: Record<string, string> = {
  step_limit: 'It took more steps than it is allowed, so it stopped.',
  timeout: 'It took longer than it is allowed, so it stopped.',
  bad_output: 'The AI answered in a way the portal could not use, so it stopped.',
  unknown_side_effect:
    'It stopped because we could not confirm whether a step finished. Kynetic has the details.',
  run_cost_cap: "This month's AI allowance is used. Contact us.",
  llm_cap: "This month's AI allowance is used. Contact us."
};

export const failureText = (code: string | null) =>
  (code && FAILURE[code]) || 'It stopped before finishing. Kynetic has the details.';

const TOOL: Record<string, string> = {
  get_contact: 'Read the contact',
  propose_quote: 'Proposed a draft quote',
  draft_message: 'Drafted a message'
};

export function stepLabel(kind: string, toolSlug: string | null): string {
  if (kind === 'model') return 'Thought about the next step';
  if (kind === 'check') return 'Checked its answer against the rules';
  if (kind === 'finish') return 'Finished';
  if (kind === 'tool')
    return toolSlug ? (TOOL[toolSlug] ?? `Used a tool (${toolSlug})`) : 'Used a tool';
  return 'Step';
}

export const STEP_STATUS_LABEL: Record<string, string> = {
  ok: 'Done',
  refused: 'Not allowed',
  failed: 'Failed',
  bad_output: 'Could not use the answer'
};

export const dollars = (micros: number) =>
  (micros / 1_000_000).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  });

export const runWhen = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC',
        timeZoneName: 'short'
      }).format(new Date(iso))
    : '';
