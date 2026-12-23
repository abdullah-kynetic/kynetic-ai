import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { getAdminChecklist, getClientOnboardingSpeed } from '@/server/admin';
import { authorize, requireUser, resolveActor } from '@/server/auth';
import { AppError } from '@/server/errors';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { A2pCard } from '../a2p-card';
import { getA2pTracking } from '@/server/messaging';
import { GoLiveButton, RegenerateButton, SignedOnForm, StepRow } from './checklist-rows';

export const metadata: Metadata = { title: 'Setup checklist' };
export const dynamic = 'force-dynamic';

/** The admin checklist for one client (F-100): owner, due date and status per step, and go-live. */
export default async function ChecklistPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const user = await requireUser(await headers());
  const actor = await resolveActor(user);
  authorize(actor, 'admin.clients.read');
  const role = actor.kyneticRole!;

  let checklist;
  try {
    checklist = await getAdminChecklist({ userId: user.id, role }, tenantId);
  } catch (err) {
    if (err instanceof AppError && (err.code === 'NOT_FOUND' || err.code === 'VALIDATION_FAILED'))
      notFound();
    throw err;
  }
  const a2p = await getA2pTracking({ tenantId, userId: user.id, role });
  const speed = await getClientOnboardingSpeed({ userId: user.id, role }, tenantId);
  const days = (n: number | null) => (n === null ? 'Not yet' : `${n} day${n === 1 ? '' : 's'}`);
  const applicable = checklist.steps.filter((s) => s.status !== 'n/a');
  const done = applicable.filter((s) => s.status === 'done').length;
  const percent = applicable.length === 0 ? 100 : Math.round((done / applicable.length) * 100);

  return (
    <PageContainer
      pageTitle='Setup checklist'
      pageDescription='Every step to take this client live. The owner sees the shared steps as a read-only progress card until go-live.'
    >
      <div className='grid max-w-5xl gap-4'>
        <p className='text-sm' role='status'>
          {checklist.goLiveAt ? (
            <Badge variant='success'>Live since {checklist.goLiveAt.slice(0, 10)}</Badge>
          ) : (
            <>
              {percent}% done · {done} of {applicable.length} applicable steps
            </>
          )}
        </p>
        <A2pCard tenantId={tenantId} tracking={a2p} canEdit={role === 'admin'} />
        <section aria-labelledby='speed-h' className='grid gap-2'>
          <h2 id='speed-h' className='font-medium'>
            Onboarding speed
          </h2>
          <SignedOnForm
            tenantId={tenantId}
            signedOn={speed.client?.signedOn ?? null}
            canEdit={role === 'admin'}
          />
          <p className='text-sm'>
            Signing to go-live: {days(speed.client?.days ?? null)}
            {!speed.client?.signedOn && ' (set the signing date to start the count)'}
          </p>
          {speed.systems.length > 0 && (
            <ul aria-label='Onboarding speed by system' className='text-sm'>
              {speed.systems.map((s) => (
                <li key={s.key}>
                  {s.name}: {days(s.days)}
                </li>
              ))}
            </ul>
          )}
        </section>
        <ul aria-label='Checklist steps'>
          {checklist.steps.map((s) => (
            <StepRow key={s.stepKey} tenantId={tenantId} step={s} currentUserId={user.id} />
          ))}
        </ul>
        {role === 'admin' && <RegenerateButton tenantId={tenantId} />}
        {!checklist.goLiveAt && (
          <GoLiveButton
            tenantId={tenantId}
            openCount={checklist.openCount}
            canMark={role === 'admin'}
          />
        )}
      </div>
    </PageContainer>
  );
}
