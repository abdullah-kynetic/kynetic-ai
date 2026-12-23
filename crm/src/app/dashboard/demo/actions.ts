'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { simulateFormLead, stopQuoteFollowUp } from '@/server/demo/views';
import { demoContext } from './_lib/context';

/** The Stop button on a follow-up run. */
export async function stopFollowUpAction(formData: FormData): Promise<void> {
  const { ctx } = await demoContext();
  const runId = String(formData.get('runId') ?? '');
  if (runId) await stopQuoteFollowUp(ctx, runId);
  revalidatePath('/dashboard/demo/followups');
}

/** "Simulate a form lead": one sample lead, one drafted text, nothing sent. */
export async function simulateLeadAction(): Promise<void> {
  const { ctx, businessName } = await demoContext();
  const lead = await simulateFormLead(ctx, { seq: Date.now() % 100, businessName });
  revalidatePath('/dashboard/demo/lead');
  redirect(`/dashboard/demo/lead?message=${lead.messageId}`);
}
