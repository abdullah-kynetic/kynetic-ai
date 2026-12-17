'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { InstallBanner } from '@/components/pwa/pwa-provider';
import { OfflineBar } from '@/components/pwa/offline-bar';
import { useOnline } from '@/components/pwa/use-online';
import { sendTelemetry } from '@/lib/pwa/client';
import {
  cacheKey,
  IndexedDbOfflineStore,
  readThrough,
  type ConversationsPayload,
  type ReadResult,
  type TodayPayload
} from '@/lib/pwa/offline';
import { useField } from './field-provider';

const timeFormat = (iso: string, tz: string) =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz });

export function DayList() {
  const { userId, tenantId, items } = useField();
  const online = useOnline();
  const [result, setResult] = useState<ReadResult<TodayPayload> | null>(null);
  const [messages, setMessages] = useState<ConversationsPayload | null>(null);

  const load = useCallback(async () => {
    const store = new IndexedDbOfflineStore();
    const key = cacheKey(userId, tenantId);
    const today = await readThrough<TodayPayload>({
      store,
      name: 'today',
      key,
      now: Date.now,
      fetchFresh: () => fetch('/api/field/day', { cache: 'no-store' })
    });
    setResult(today);
    if (today.source === 'cache') sendTelemetry('offline_load');
    const convo = await readThrough<ConversationsPayload>({
      store,
      name: 'conversations',
      key,
      now: Date.now,
      fetchFresh: () => fetch('/api/pwa/conversations', { cache: 'no-store' })
    });
    setMessages(convo.source === 'none' ? null : convo.payload);
  }, [userId, tenantId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    window.addEventListener('online', load);
    return () => window.removeEventListener('online', load);
  }, [load]);

  const loadedAt = result && result.source !== 'none' ? result.fetchedAt : null;
  const waitingFor = (id: string) =>
    items.filter((i) => i.appointmentId === id && i.status === 'waiting').length;

  return (
    <div className='flex flex-col'>
      <OfflineBar loadedAt={loadedAt} />
      <div className='flex flex-col gap-4 p-4'>
        <InstallBanner />
        {!result ? (
          <div className='flex flex-col gap-3' aria-busy='true' aria-label='Loading visits'>
            <Skeleton className='h-24 w-full' />
            <Skeleton className='h-24 w-full' />
          </div>
        ) : result.source === 'none' ? (
          <div role='status' className='bg-card border-border rounded-lg border p-4 text-sm'>
            <p>
              {result.reason === 'expired'
                ? 'Reconnect to see today’s schedule.'
                : result.reason === 'forbidden'
                  ? 'You are not signed in or this account is not active. Sign in again.'
                  : online
                    ? 'Could not load today’s visits.'
                    : 'You are offline and no saved list is on this phone yet.'}
            </p>
            <Button className='mt-3 min-h-12' variant='outline' onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : result.payload.visits.length === 0 ? (
          <p className='text-muted-foreground py-8 text-center'>
            No visits today. Enjoy the quiet.
          </p>
        ) : (
          <>
            {result.source === 'cache' ? (
              <p className='text-muted-foreground text-xs'>Could not load. Showing saved copy.</p>
            ) : null}
            <ul className='flex flex-col gap-3'>
              {result.payload.visits.map((v) => (
                <li key={v.id}>
                  <Link
                    href={`/field/${v.id}`}
                    className='bg-card border-border flex min-h-14 flex-col gap-1 rounded-lg border p-4'
                  >
                    <span className='flex items-center justify-between gap-2 text-sm font-medium'>
                      <span>
                        {timeFormat(v.startsAt, result.payload.timezone)} to{' '}
                        {timeFormat(v.endsAt, result.payload.timezone)}
                      </span>
                      {waitingFor(v.id) > 0 ? (
                        <span className='text-muted-foreground text-xs'>
                          Waiting to upload ({waitingFor(v.id)})
                        </span>
                      ) : null}
                    </span>
                    <span className='text-base'>{v.customerName}</span>
                    {v.service ? (
                      <span className='text-muted-foreground text-sm'>{v.service}</span>
                    ) : null}
                    {v.address ? (
                      <span className='text-muted-foreground text-sm'>{v.address}</span>
                    ) : null}
                    {v.phoneLast4 ? (
                      <span className='text-muted-foreground text-xs'>
                        Phone ending {v.phoneLast4}
                      </span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {messages && messages.conversations.length > 0 ? (
          <section aria-label='Recent messages' className='flex flex-col gap-2'>
            <h2 className='text-sm font-semibold'>Recent messages</h2>
            <ul className='flex flex-col gap-2'>
              {messages.conversations.slice(0, 5).map((c) => (
                <li key={c.id} className='bg-card border-border rounded-lg border p-3 text-sm'>
                  <span className='font-medium'>{c.customerName}</span>
                  <span className='text-muted-foreground block truncate'>
                    {c.messages.at(-1)?.body ?? ''}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
