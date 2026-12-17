'use server';

import {
  BroadcastError,
  cancelBroadcast,
  createBroadcastDraft,
  listMarketingSenders,
  pauseBroadcast,
  resumeBroadcast,
  scheduleBroadcast,
  sendTestBroadcast,
  updateBroadcastDraft,
  type BodySnapshot,
  type Segment
} from '@/server/email';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { broadcastPageContext } from './shared';

// SPEC-6-02 section 10. Plain form posts: each action does one thing, then sends the owner back to the
// step they were on with either a saved notice or the reason it did not work. Nothing here sends to
// customers; scheduling hands the broadcast to the worker, which still passes every person through the
// consent and send gate (SPEC-6-02 section 7).

const LIST = '/dashboard/email/broadcasts';
const at = (id: string, step: string, extra: Record<string, string> = {}) =>
  `${LIST}/${id}?${new URLSearchParams({ step, ...extra }).toString()}`;

async function owner() {
  const page = await broadcastPageContext();
  if (page.kind !== 'ok') redirect(LIST);
  return page;
}

function messageOf(err: unknown): string {
  if (err instanceof BroadcastError) return err.message;
  return 'That did not work. Try again.';
}

const words = (raw: FormDataEntryValue | null) =>
  String(raw ?? '')
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 50);

export async function createDraftAction(): Promise<void> {
  const { ctx } = await owner();
  let target: string;
  try {
    const senders = await listMarketingSenders(ctx);
    const sender = senders.find((s) => s.status === 'verified') ?? senders[0];
    if (!sender) {
      target = `${LIST}?error=${encodeURIComponent('Set up a marketing sender before your first broadcast.')}`;
    } else {
      const row = await createBroadcastDraft(ctx, {
        name: 'Untitled broadcast',
        subject: 'News from {{business_name}}',
        senderId: sender.id,
        body: { blocks: [{ type: 'paragraph', text: 'Hi {{first_name}},' }] },
        segment: {}
      });
      target = at(row.id, 'audience');
    }
  } catch (err) {
    target = `${LIST}?error=${encodeURIComponent(messageOf(err))}`;
  }
  revalidatePath(LIST);
  redirect(target);
}

export async function saveAudienceAction(id: string, form: FormData): Promise<void> {
  const { ctx } = await owner();
  const segment: Segment = {};
  const tagsAny = words(form.get('tagsAny'));
  const excludeTags = words(form.get('excludeTags'));
  const stageIn = words(form.get('stageIn'));
  if (tagsAny.length) segment.tagsAny = tagsAny;
  if (excludeTags.length) segment.excludeTags = excludeTags;
  if (stageIn.length) segment.stageIn = stageIn;
  let target = at(id, 'content', { saved: 'audience' });
  try {
    await updateBroadcastDraft(ctx, id, { segment });
  } catch (err) {
    target = at(id, 'audience', { error: messageOf(err) });
  }
  redirect(target);
}

/** The Content step's simple form becomes the block body: a heading, paragraphs and one button. */
function bodyFrom(form: FormData): BodySnapshot {
  const blocks: BodySnapshot['blocks'] = [];
  const heading = String(form.get('heading') ?? '').trim();
  if (heading) blocks.push({ type: 'heading', text: heading });
  for (const p of String(form.get('message') ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean))
    blocks.push({ type: 'paragraph', text: p });
  const buttonText = String(form.get('buttonText') ?? '').trim();
  const buttonUrl = String(form.get('buttonUrl') ?? '').trim();
  if (buttonText && buttonUrl) blocks.push({ type: 'button', text: buttonText, url: buttonUrl });
  return { blocks };
}

export async function saveContentAction(id: string, form: FormData): Promise<void> {
  const { ctx } = await owner();
  let target = at(id, 'review', { saved: 'content' });
  try {
    await updateBroadcastDraft(ctx, id, {
      name: String(form.get('name') ?? ''),
      senderId: String(form.get('senderId') ?? ''),
      subject: String(form.get('subject') ?? ''),
      preheader: String(form.get('preheader') ?? ''),
      body: bodyFrom(form)
    });
  } catch (err) {
    target = at(id, 'content', { error: messageOf(err) });
  }
  redirect(target);
}

export async function sendTestAction(id: string): Promise<void> {
  const { ctx, email } = await owner();
  let target = at(id, 'review', { saved: 'test' });
  try {
    await sendTestBroadcast(ctx, id, email);
  } catch (err) {
    target = at(id, 'review', { error: messageOf(err) });
  }
  redirect(target);
}

export async function scheduleAction(id: string, form: FormData): Promise<void> {
  const { ctx } = await owner();
  if (form.get('consent') !== 'yes') {
    redirect(
      at(id, 'review', { error: 'Tick the box to confirm these people agreed to hear from you.' })
    );
  }
  if (form.get('needsAccept') === 'yes' && form.get('acceptDays') !== 'yes') {
    redirect(
      at(id, 'review', {
        error: 'Tick the box to accept that this broadcast takes more than one day.'
      })
    );
  }
  const whenRaw = String(form.get('when') ?? 'now');
  let when: Date | 'now' = 'now';
  if (whenRaw === 'later') {
    const local = String(form.get('sendAt') ?? '');
    const parsed = new Date(`${local}Z`);
    if (!local || Number.isNaN(parsed.getTime())) {
      redirect(at(id, 'review', { error: 'Pick a date and time to send.' }));
    }
    when = parsed;
  }
  let target = `${LIST}/${id}?saved=scheduled`;
  try {
    await scheduleBroadcast(ctx, id, when);
  } catch (err) {
    target = at(id, 'review', { error: messageOf(err) });
  }
  revalidatePath(LIST);
  redirect(target);
}

async function control(id: string, fn: typeof pauseBroadcast, saved: string): Promise<void> {
  const { ctx } = await owner();
  let target = `${LIST}/${id}?saved=${saved}`;
  try {
    await fn(ctx, id);
  } catch (err) {
    target = `${LIST}/${id}?error=${encodeURIComponent(messageOf(err))}`;
  }
  revalidatePath(LIST);
  redirect(target);
}

export async function pauseAction(id: string): Promise<void> {
  await control(id, pauseBroadcast, 'paused');
}
export async function resumeAction(id: string): Promise<void> {
  await control(id, resumeBroadcast, 'resumed');
}
export async function cancelAction(id: string): Promise<void> {
  await control(id, cancelBroadcast, 'cancelled');
}
