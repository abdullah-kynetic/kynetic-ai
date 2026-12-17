import {
  RUN_STATUS_LABEL,
  RUN_STATUS_TONE,
  dollars,
  runWhen
} from '@/components/agents/run-labels';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/states';
import { listClientAgentRuns, recipeLabel } from '@/server/agents';
import type { Metadata } from 'next';
import Link from 'next/link';
import { SettingsPage } from '../settings-page';
import { aiRunsContext } from './context';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'AI runs', robots: { index: false, follow: false } };

// SPEC-4-07 section 10: the client's list of agent runs. A table on wide screens, cards on a phone.

const TITLE = 'AI runs';
const DESCRIPTION =
  'Each time an AI helper worked on something for you, what it did and what it cost.';

export default async function AiRunsPage() {
  const page = await aiRunsContext();
  if (page.kind === 'no_permission')
    return (
      <SettingsPage
        pageTitle={TITLE}
        access={false}
        accessFallback='You do not have access to AI runs. Ask the account owner.'
      >
        {null}
      </SettingsPage>
    );
  const { rows } = await listClientAgentRuns(page.ctx);
  if (!page.moduleOn && rows.length === 0)
    return (
      <SettingsPage
        pageTitle={TITLE}
        access={false}
        accessFallback='AI helpers are not on for your account. Ask Kynetic to turn them on.'
      >
        {null}
      </SettingsPage>
    );

  return (
    <SettingsPage pageTitle={TITLE} pageDescription={DESCRIPTION}>
      {!page.flagOn ? (
        <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
          AI helpers are switched off right now. Past runs still show here.
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState
          title='No AI runs yet'
          description='When an AI helper drafts something for you, it shows up here.'
        />
      ) : (
        <>
          <table className='hidden w-full text-left text-sm md:table'>
            <caption className='sr-only'>AI runs, newest first</caption>
            <thead>
              <tr className='border-b'>
                <th scope='col' className='py-2 pr-3 font-medium'>
                  What
                </th>
                <th scope='col' className='py-2 pr-3 font-medium'>
                  Status
                </th>
                <th scope='col' className='py-2 pr-3 font-medium'>
                  Started
                </th>
                <th scope='col' className='py-2 pr-3 font-medium'>
                  Steps
                </th>
                <th scope='col' className='py-2 font-medium'>
                  Cost
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className='border-b'>
                  <td className='py-2 pr-3'>
                    <Link
                      className='font-medium underline-offset-4 hover:underline'
                      href={`/dashboard/settings/ai-runs/${r.id}`}
                    >
                      {recipeLabel(r.recipeKey)}
                    </Link>
                  </td>
                  <td className='py-2 pr-3'>
                    <Badge variant={RUN_STATUS_TONE[r.status] ?? 'neutral'}>
                      {RUN_STATUS_LABEL[r.status] ?? r.status}
                    </Badge>
                  </td>
                  <td className='py-2 pr-3'>{runWhen(r.startedAt)}</td>
                  <td className='py-2 pr-3'>
                    {r.stepsUsed} of {r.maxSteps}
                  </td>
                  <td className='py-2'>{dollars(r.costMicros)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className='flex flex-col gap-3 md:hidden' aria-label='AI runs, newest first'>
            {rows.map((r) => (
              <li key={r.id} className='bg-card rounded-[var(--radius-card)] border p-4'>
                <div className='flex items-start justify-between gap-2'>
                  <Link
                    className='inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline'
                    href={`/dashboard/settings/ai-runs/${r.id}`}
                  >
                    {recipeLabel(r.recipeKey)}
                  </Link>
                  <Badge variant={RUN_STATUS_TONE[r.status] ?? 'neutral'}>
                    {RUN_STATUS_LABEL[r.status] ?? r.status}
                  </Badge>
                </div>
                <p className='mt-1 text-sm'>Started {runWhen(r.startedAt)}</p>
                <p className='text-sm'>
                  {r.stepsUsed} of {r.maxSteps} steps, {dollars(r.costMicros)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </SettingsPage>
  );
}
