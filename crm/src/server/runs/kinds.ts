// SPEC-O1: the run kind registry is code, not a table. A guard test fails the build when a
// withRun() call uses a kind that is not listed here.
export type RunKindDef = { label: string; clientSafe: boolean; replayable: boolean };

export const RUN_KINDS: Record<string, RunKindDef> = {
  'webhook.process': { label: 'Webhook processing', clientSafe: false, replayable: true },
  'job.run': { label: 'Background job', clientSafe: false, replayable: false },
  'outbound.gate': { label: 'Send decision', clientSafe: true, replayable: false },
  'service.send': { label: 'Automated send', clientSafe: true, replayable: false },
  'n8n.execution': { label: 'Workflow run', clientSafe: false, replayable: false },
  'runs.test': { label: 'Run recorder test kind', clientSafe: true, replayable: false },
  'runs.test.platform': { label: 'Platform-only test kind', clientSafe: false, replayable: false }
};

/** Kinds starting with `job.` are derived from the queue name and share the `job.run` entry. */
export function resolveKind(kind: string): RunKindDef | null {
  if (kind in RUN_KINDS) return RUN_KINDS[kind]!;
  if (kind.startsWith('job.')) return RUN_KINDS['job.run']!;
  return null;
}
