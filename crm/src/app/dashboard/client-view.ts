// What the client dashboard shows from reads it already has. Pure, so it is unit tested.

/** Activity types a client sees as they are. */
const LABELS: Record<string, string> = {
  call: 'Call',
  sms: 'Text',
  email: 'Email',
  stage_change: 'Stage change',
  note: 'Note',
  task: 'Task',
  appointment: 'Appointment'
};

/** `system` rows are mostly run notes (blocked sends, calls that could not start). These two are results. */
const RESULT_PREFIXES = ['New lead from ', 'Referred '];

/**
 * The label for one activity row on the client dashboard, or null when the row is a technical run or a
 * failure, which clients never see (Dec 12 rule).
 */
export function clientActivityLabel(item: { type: string; summary: string }): string | null {
  if (item.type === 'system')
    return RESULT_PREFIXES.some((p) => item.summary.startsWith(p)) ? 'Lead' : null;
  if ((item.type === 'sms' || item.type === 'email') && /^(Text|Email) failed/.test(item.summary))
    return null;
  return LABELS[item.type] ?? null;
}
