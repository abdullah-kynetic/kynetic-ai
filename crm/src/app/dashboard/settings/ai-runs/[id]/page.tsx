import { LiveRefresh } from '@/components/agents/live-refresh';
import {
  RUN_STATUS_LABEL,
  RUN_STATUS_TONE,
  STEP_STATUS_LABEL,
  dollars,
  failureText,
  runWhen,
  stepLabel
} from '@/components/agents/run-labels';
import { Badge } from '@/components/ui/badge';
import { getClientAgentRun, recipeLabel } from '@/server/agents';
import { AppError } from '@/server/errors';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SettingsPage } from '../../settings-page';
import { aiRunsContext } from '../context';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'AI run', robots: { index: false, follow: false } };

// SPEC-4-07 section 10: one agent run, its steps in plain words, its cost, and the checkpoint card
// while it waits for a person. Nothing on this page approves, sends or changes anything.

const CHECKPOINT_KIND: Record<string, string> = {
  money: 'a price or quote',
  first_message: 'a first message to a customer',
  legal: 'a legal step',
  licensed: 'work that needs a licence',
  other: 'a step'
};

export default async function AiRunPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, page] = await Promise.all([params, aiRunsContext()]);
  if (page.kind === 'no_permission')
    return (
      <SettingsPage
        pageTitle='AI run'
        access={false}
        accessFallback='You do not have access to AI runs. Ask the account owner.'
      >
        {null}
      </SettingsPage>
    );
  let data: Awaited<ReturnType<typeof getClientAgentRun>>;
  try {
    data = await getClientAgentRun(page.ctx, id);
  } catch (err) {
    if (err instanceof AppError && (err.code === 'NOT_FOUND' || err.code === 'VALIDATION_FAILED'))
      notFound();
    throw err;
  }
  const { run, steps, checkpoint } = data;
  const label = recipeLabel(run.recipeKey);

  return (
    <SettingsPage pageTitle={label} pageDescription={`Started ${runWhen(run.startedAt)}`}>
      <p>
        <Link className='text-sm underline underline-offset-4' href='/dashboard/settings/ai-runs'>
          Back to AI runs
        </Link>
      </p>
      <dl className='grid gap-3 sm:grid-cols-3'>
        <div className='rounded-md border p-3'>
          <dt className='text-muted-foreground text-sm'>Status</dt>
          <dd className='mt-1'>
            <Badge variant={RUN_STATUS_TONE[run.status] ?? 'neutral'}>
              {RUN_STATUS_LABEL[run.status] ?? run.status}
            </Badge>
          </dd>
        </div>
        <div className='rounded-md border p-3'>
          <dt className='text-muted-foreground text-sm'>Steps</dt>
          <dd className='mt-1 font-semibold'>
            {run.stepsUsed} of {run.maxSteps}
          </dd>
        </div>
        <div className='rounded-md border p-3'>
          <dt className='text-muted-foreground text-sm'>Cost</dt>
          <dd className='mt-1 font-semibold'>{dollars(run.costMicros)}</dd>
        </div>
      </dl>

      {run.status === 'running' ? <LiveRefresh /> : null}
      {run.status === 'capped' ? (
        <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
          This month&apos;s AI allowance is used. Contact us.
        </p>
      ) : null}
      {run.status === 'failed' || run.status === 'timed_out' ? (
        <p
          role='alert'
          className='border-destructive text-destructive rounded-[var(--radius-card)] border p-3 text-sm'
        >
          {failureText(run.errorCode)}
        </p>
      ) : null}
      {run.status === 'awaiting_approval' ? (
        <section
          aria-label='Waiting for approval'
          className='bg-card flex flex-col gap-2 rounded-[var(--radius-card)] border p-4'
        >
          <h2 className='font-semibold'>Waiting for approval</h2>
          {checkpoint ? (
            <>
              <p className='text-sm'>
                The AI stopped before {CHECKPOINT_KIND[checkpoint.kind] ?? 'a step'}. A person (
                {checkpoint.requiredRole === 'owner' ? 'the account owner' : 'your team'}) has to
                approve it. Nothing has been sent.
              </p>
              <p className='text-sm'>
                <span className='font-medium'>What it wants to do:</span> {checkpoint.summary}
              </p>
              <p className='text-muted-foreground text-sm'>
                If nobody decides by {runWhen(checkpoint.expiresAt)}, the step is dropped.
              </p>
            </>
          ) : (
            <p className='text-sm'>A person has to approve the next step. Nothing has been sent.</p>
          )}
        </section>
      ) : null}

      <section aria-label='Steps' className='flex flex-col gap-2'>
        <h2 className='text-lg font-semibold'>Steps</h2>
        {steps.length === 0 ? (
          <p className='text-sm'>No steps yet.</p>
        ) : (
          <ol className='flex flex-col gap-2'>
            {steps.map((s) => (
              <li key={s.seq} className='rounded-md border p-3'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <p className='font-medium'>
                    {s.seq}. {stepLabel(s.kind, s.toolSlug)}
                  </p>
                  <span className='text-sm'>{STEP_STATUS_LABEL[s.status] ?? s.status}</span>
                </div>
                {s.reason ? (
                  <p className='text-muted-foreground mt-1 text-sm break-words'>{s.reason}</p>
                ) : null}
                <p className='text-muted-foreground text-xs'>{runWhen(s.createdAt)}</p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </SettingsPage>
  );
}
