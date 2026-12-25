import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getEnv } from '@/server/env';
import { listMetros, listTodaysTouches, pacificToday } from '@/server/outreach';
import { agencyCaller } from '../../agency/caller';
import { MetroPanel } from './metro-panel';
import { TodayList } from './today-list';

export const dynamic = 'force-dynamic';

export default async function OutreachTodayPage() {
  if (!getEnv().OUTREACH_TRACKER_ENABLED) notFound();
  const caller = await agencyCaller();
  const today = pacificToday();
  const [touches, metros] = await Promise.all([
    listTodaysTouches(caller, today),
    listMetros(caller)
  ]);
  return (
    <div className='space-y-8'>
      <section className='space-y-3'>
        <div className='flex flex-wrap items-baseline justify-between gap-2'>
          <h2 className='text-lg font-medium'>Today&apos;s hand touches ({touches.length})</h2>
          <Link href='/admin/prospecting/outreach/import' className='text-sm underline'>
            Import a list
          </Link>
        </div>
        <p className='text-muted-foreground text-sm'>
          Copy each message, do the touch by hand, then mark it done. This page sends nothing.
        </p>
        <TodayList touches={touches} />
      </section>
      <MetroPanel
        metros={metros.map((m) => ({
          id: m.id,
          name: m.name,
          owners: m.owners,
          batchSize: m.batchSize,
          activeBatches: m.activeBatches
        }))}
      />
    </div>
  );
}
