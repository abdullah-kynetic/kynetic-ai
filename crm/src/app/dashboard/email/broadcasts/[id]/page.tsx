import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import {
  bodySnapshotSchema,
  BroadcastError,
  getBroadcast,
  listMarketingSenders,
  readCounts,
  reviewBroadcast,
  segmentSchema,
  type BroadcastStatus
} from '@/server/email';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  cancelAction,
  pauseAction,
  resumeAction,
  saveAudienceAction,
  saveContentAction,
  scheduleAction,
  sendTestAction
} from '../actions';
import { FormNotice, ModuleOff, NoPermission, SendingOffBanner } from '../notices';
import {
  BLOCKER_TEXT,
  broadcastPageContext,
  dateTimeLabel,
  n,
  SKIP_REASON_TEXT,
  STATUS_LABEL,
  STATUS_TONE
} from '../shared';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Broadcast', robots: { index: false, follow: false } };

// SPEC-6-02 section 10: the builder (Audience, Content, Review, Schedule) while the broadcast is a
// draft, and the report once it is scheduled or sending. Every form posts to a server action; the
// worker still passes each person through the consent and send gate when it sends.

type Step = 'audience' | 'content' | 'review';
const STEPS: { key: Step; label: string; hash?: string }[] = [
  { key: 'audience', label: 'Audience' },
  { key: 'content', label: 'Content' },
  { key: 'review', label: 'Review' },
  { key: 'review', label: 'Schedule', hash: '#schedule' }
];
type Broadcast = Awaited<ReturnType<typeof getBroadcast>>;
type Ctx = Extract<Awaited<ReturnType<typeof broadcastPageContext>>, { kind: 'ok' }>['ctx'];

const field = 'flex flex-col gap-1.5';
const hint = 'text-muted-foreground text-sm';
const card = 'rounded-[var(--radius-card)] border bg-card p-4 sm:p-5';

function StepNav({ id, step }: { id: string; step: Step }) {
  return (
    <nav aria-label='Broadcast steps'>
      <ol className='flex flex-col gap-2 sm:flex-row sm:gap-4'>
        {STEPS.map((s, i) => {
          const current = s.key === step && !s.hash;
          return (
            <li key={s.label}>
              <Link
                href={`/dashboard/email/broadcasts/${id}?step=${s.key}${s.hash ?? ''}`}
                aria-current={current ? 'step' : undefined}
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm underline-offset-4 hover:underline ${current ? 'bg-muted font-medium' : ''}`}
              >
                <span aria-hidden='true'>{i + 1}.</span> {s.label}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function AudienceStep({ b }: { b: Broadcast }) {
  const seg = segmentSchema.safeParse(b.segment);
  const s = seg.success ? seg.data : {};
  return (
    <section aria-labelledby='audience-title' className={card}>
      <h2 id='audience-title' className='text-lg font-medium'>
        Audience
      </h2>
      <p className={hint}>
        Only contacts who agreed to hear from you by email are included. Leave everything empty to
        send to all of them.
      </p>
      <form action={saveAudienceAction.bind(null, b.id)} className='mt-4 flex flex-col gap-4'>
        <div className={field}>
          <Label htmlFor='tagsAny'>Contacts with any of these tags</Label>
          <Input
            id='tagsAny'
            name='tagsAny'
            defaultValue={(s.tagsAny ?? []).join(', ')}
            aria-describedby='tags-hint'
          />
          <p id='tags-hint' className={hint}>
            Separate tags with commas.
          </p>
        </div>
        <div className={field}>
          <Label htmlFor='excludeTags'>Leave out contacts with these tags</Label>
          <Input
            id='excludeTags'
            name='excludeTags'
            defaultValue={(s.excludeTags ?? []).join(', ')}
          />
        </div>
        <div className={field}>
          <Label htmlFor='stageIn'>Only these contact stages</Label>
          <Input id='stageIn' name='stageIn' defaultValue={(s.stageIn ?? []).join(', ')} />
        </div>
        <div>
          <Button type='submit'>Save and continue</Button>
        </div>
      </form>
    </section>
  );
}

async function ContentStep({ b, ctx }: { b: Broadcast; ctx: Ctx }) {
  const senders = await listMarketingSenders(ctx);
  const body = bodySnapshotSchema.safeParse(b.bodySnapshot);
  const blocks = body.success ? body.data.blocks : [];
  const heading = blocks.find((x) => x.type === 'heading');
  const button = blocks.find((x) => x.type === 'button');
  const message = blocks
    .filter((x) => x.type === 'paragraph')
    .map((x) => ('text' in x ? x.text : ''))
    .join('\n\n');
  return (
    <section aria-labelledby='content-title' className={card}>
      <h2 id='content-title' className='text-lg font-medium'>
        Content
      </h2>
      <p className={hint}>
        You can use {'{{first_name}}'} and {'{{business_name}}'}. Your address and an unsubscribe
        link are added to the bottom of every email.
      </p>
      <form action={saveContentAction.bind(null, b.id)} className='mt-4 flex flex-col gap-4'>
        <div className={field}>
          <Label htmlFor='name'>Name (only you see this)</Label>
          <Input id='name' name='name' required maxLength={120} defaultValue={b.name} />
        </div>
        <div className={field}>
          <Label htmlFor='senderId'>From</Label>
          <NativeSelect
            id='senderId'
            name='senderId'
            defaultValue={b.senderId}
            className='w-full sm:w-96'
          >
            {senders.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {`${s.fromName} <${s.local}@${s.domain}>${s.status === 'verified' ? '' : ' (not verified)'}`}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className={field}>
          <Label htmlFor='subject'>Subject</Label>
          <Input id='subject' name='subject' required maxLength={200} defaultValue={b.subject} />
        </div>
        <div className={field}>
          <Label htmlFor='preheader'>Preview text (optional)</Label>
          <Input id='preheader' name='preheader' maxLength={200} defaultValue={b.preheader ?? ''} />
        </div>
        <div className={field}>
          <Label htmlFor='heading'>Heading (optional)</Label>
          <Input
            id='heading'
            name='heading'
            defaultValue={heading && 'text' in heading ? heading.text : ''}
          />
        </div>
        <div className={field}>
          <Label htmlFor='message'>Message</Label>
          <Textarea
            id='message'
            name='message'
            rows={8}
            required
            defaultValue={message}
            aria-describedby='message-hint'
          />
          <p id='message-hint' className={hint}>
            Leave an empty line between paragraphs.
          </p>
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className={field}>
            <Label htmlFor='buttonText'>Button text (optional)</Label>
            <Input
              id='buttonText'
              name='buttonText'
              maxLength={80}
              defaultValue={button && 'text' in button ? button.text : ''}
            />
          </div>
          <div className={field}>
            <Label htmlFor='buttonUrl'>Button link (https)</Label>
            <Input
              id='buttonUrl'
              name='buttonUrl'
              type='url'
              defaultValue={button && 'url' in button ? button.url : ''}
            />
          </div>
        </div>
        <div>
          <Button type='submit'>Save and review</Button>
        </div>
      </form>
    </section>
  );
}

async function ReviewStep({ b, ctx, email }: { b: Broadcast; ctx: Ctx; email: string }) {
  const r = await reviewBroadcast(ctx, b.id);
  const multiDay = r.estimate.finishDelayDays > 0;
  const blocked = r.blockers.length > 0;
  return (
    <>
      <section aria-labelledby='review-title' className={card}>
        <h2 id='review-title' className='text-lg font-medium'>
          Review
        </h2>
        <dl className='mt-4 grid gap-4 sm:grid-cols-2'>
          <div>
            <dt className={hint}>Goes to</dt>
            <dd className='text-2xl font-medium'>{n(r.count)} people</dd>
          </div>
          <div>
            <dt className={hint}>Left out</dt>
            <dd>
              {n(r.excludedBy.noConsent)} with no email consent, {n(r.excludedBy.suppressed)}{' '}
              unsubscribed or bounced
            </dd>
          </div>
          <div>
            <dt className={hint}>From</dt>
            <dd>{r.from ?? 'No verified sender'}</dd>
          </div>
          <div>
            <dt className={hint}>Test email</dt>
            <dd>{r.testSentAt ? `Sent ${dateTimeLabel(r.testSentAt)}` : 'Not sent yet'}</dd>
          </div>
        </dl>
        <form action={sendTestAction.bind(null, b.id)} className='mt-4'>
          <Button type='submit' variant='outline'>
            Send test to me
          </Button>
          <p className={`${hint} mt-1`}>It goes to {email}.</p>
        </form>
        <div className='mt-4'>
          <h3 className='font-medium'>Footer on every email</h3>
          <p className='mt-1 whitespace-pre-line rounded-lg bg-muted p-3 text-sm'>
            {r.footerPreview ??
              'Add your business mailing address to the sender to see the footer.'}
          </p>
        </div>
        {blocked ? (
          <div className='mt-4' role='alert'>
            <h3 className='font-medium'>Before you can schedule</h3>
            <ul className='mt-1 list-disc pl-5 text-sm'>
              {r.blockers.map((k) => (
                <li key={k}>{BLOCKER_TEXT[k] ?? k}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section id='schedule' aria-labelledby='schedule-title' className={card}>
        <h2 id='schedule-title' className='text-lg font-medium'>
          Schedule
        </h2>
        <form action={scheduleAction.bind(null, b.id)} className='mt-4 flex flex-col gap-4'>
          {multiDay ? (
            <p className='text-sm'>
              About {n(r.estimate.perDay)} emails go out a day to protect your reputation, so this
              one takes {r.estimate.finishDelayDays + 1} days
              {r.estimate.finishesOn ? ` and should finish on ${r.estimate.finishesOn}` : ''}.
            </p>
          ) : null}
          <fieldset className='flex flex-col gap-2'>
            <legend className='text-sm font-medium'>When</legend>
            <label className='flex min-h-11 items-center gap-2 text-sm'>
              <input type='radio' name='when' value='now' defaultChecked className='size-4' /> Send
              now
            </label>
            <label className='flex min-h-11 items-center gap-2 text-sm'>
              <input type='radio' name='when' value='later' className='size-4' /> Send later
            </label>
            <div className={field}>
              <Label htmlFor='sendAt'>Date and time (UTC)</Label>
              <Input id='sendAt' name='sendAt' type='datetime-local' className='w-full sm:w-64' />
            </div>
          </fieldset>
          <label className='flex min-h-11 items-center gap-2 text-sm'>
            <input type='checkbox' name='consent' value='yes' required className='size-4' />
            These people agreed to hear from us.
          </label>
          {multiDay ? (
            <>
              <input type='hidden' name='needsAccept' value='yes' />
              <label className='flex min-h-11 items-center gap-2 text-sm'>
                <input type='checkbox' name='acceptDays' value='yes' required className='size-4' />
                I understand it takes {r.estimate.finishDelayDays + 1} days to finish.
              </label>
            </>
          ) : null}
          <div className='sticky bottom-0 -mx-4 border-t bg-card p-4 sm:static sm:mx-0 sm:border-0 sm:p-0'>
            <Button type='submit' disabled={blocked} className='w-full sm:w-auto'>
              Schedule
            </Button>
          </div>
        </form>
      </section>
    </>
  );
}

const SENDING: BroadcastStatus[] = ['scheduled', 'sending'];

function Report({ b }: { b: Broadcast }) {
  const status = b.status as BroadcastStatus;
  const c = readCounts(b.counts);
  const total = b.segmentCountPreview ?? 0;
  const reasons = Object.entries(c.skippedByReason).filter(([, v]) => v > 0);
  return (
    <section aria-labelledby='report-title' className={card}>
      <div className='flex flex-wrap items-center gap-2'>
        <h2 id='report-title' className='text-lg font-medium'>
          Report
        </h2>
        <Badge variant={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
      </div>
      {status === 'scheduled' && b.scheduledAt ? (
        <p className='mt-2'>Scheduled for {dateTimeLabel(b.scheduledAt)}.</p>
      ) : null}
      {status === 'sending' || status === 'paused' ? (
        <p className='mt-2'>
          Sending: {n(c.sent)} of {n(total)}. Sends in small batches to protect your reputation.
        </p>
      ) : null}
      {status === 'sent' ? (
        <p className='mt-2'>
          Sent to {n(c.sent)} people. {n(c.skipped)} skipped
          {reasons.length ? ' (see why below)' : ''}.
        </p>
      ) : null}
      {status === 'paused' && b.pauseReason ? (
        <p className={`${hint} mt-1`}>
          Paused: {b.pauseReason === 'manual' ? 'by you' : b.pauseReason.replaceAll('_', ' ')}.
        </p>
      ) : null}
      <dl className='mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4'>
        {(
          [
            ['Sent', c.sent],
            ['Delivered', c.delivered],
            ['Bounced', c.bounced],
            ['Skipped', c.skipped]
          ] as const
        ).map(([label, v]) => (
          <div key={label}>
            <dt className={hint}>{label}</dt>
            <dd className='text-xl font-medium'>{n(v)}</dd>
          </div>
        ))}
      </dl>
      {reasons.length ? (
        <details className='mt-4'>
          <summary className='min-h-11 cursor-pointer py-2 text-sm font-medium'>
            Why people were skipped
          </summary>
          <ul className='list-disc pl-5 text-sm'>
            {reasons.map(([k, v]) => (
              <li key={k}>
                {n(v)}: {SKIP_REASON_TEXT[k] ?? k.replaceAll('_', ' ')}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className='mt-4 flex flex-wrap gap-2'>
        {SENDING.includes(status) ? (
          <form action={pauseAction.bind(null, b.id)}>
            <Button type='submit' variant='outline'>
              Pause
            </Button>
          </form>
        ) : null}
        {status === 'paused' ? (
          <form action={resumeAction.bind(null, b.id)}>
            <Button type='submit'>Resume</Button>
          </form>
        ) : null}
        {[...SENDING, 'paused'].includes(status) ? (
          <form action={cancelAction.bind(null, b.id)}>
            <Button type='submit' variant='destructive'>
              Cancel broadcast
            </Button>
          </form>
        ) : null}
      </div>
    </section>
  );
}

export default async function BroadcastPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ step?: string; saved?: string; error?: string }>;
}) {
  const [{ id }, query, page] = await Promise.all([params, searchParams, broadcastPageContext()]);
  if (page.kind === 'signed_out') redirect('/sign-in');
  if (page.kind === 'no_client')
    return (
      <PageContainer pageTitle='Broadcast' access={false}>
        {null}
      </PageContainer>
    );
  if (page.kind === 'no_permission')
    return (
      <PageContainer pageTitle='Broadcast'>
        <NoPermission />
      </PageContainer>
    );
  let b: Broadcast;
  try {
    b = await getBroadcast(page.ctx, id);
  } catch (err) {
    if (err instanceof BroadcastError && err.code === 'MODULE_OFF')
      return (
        <PageContainer pageTitle='Broadcast'>
          <ModuleOff />
        </PageContainer>
      );
    if (err instanceof BroadcastError && err.code === 'NOT_FOUND') notFound();
    throw err;
  }
  const step: Step = query.step === 'content' || query.step === 'review' ? query.step : 'audience';
  const isDraft = b.status === 'draft';
  return (
    <PageContainer
      pageTitle={b.name}
      pageDescription={isDraft ? 'Build your broadcast, then review and schedule it' : b.subject}
      pageHeaderAction={
        <Link
          href='/dashboard/email/broadcasts'
          className='inline-flex min-h-11 items-center text-sm underline underline-offset-4'
        >
          All broadcasts
        </Link>
      }
    >
      <SendingOffBanner on={page.sendingOn} />
      <FormNotice saved={query.saved} error={query.error} />
      {isDraft ? (
        <>
          <StepNav id={b.id} step={step} />
          {step === 'audience' ? <AudienceStep b={b} /> : null}
          {step === 'content' ? <ContentStep b={b} ctx={page.ctx} /> : null}
          {step === 'review' ? <ReviewStep b={b} ctx={page.ctx} email={page.email} /> : null}
        </>
      ) : (
        <Report b={b} />
      )}
    </PageContainer>
  );
}
