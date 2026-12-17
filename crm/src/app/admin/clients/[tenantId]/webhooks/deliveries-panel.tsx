import type { HookDeliveryRow } from '@/server/integrations/n8n-deliveries';
import { replayHookDeliveryAction } from './actions';

// T4-A2 (SPEC-4-S1-02 section 10): last delivery status, recent pushes, and a replay button for a
// failed push. Event names and ids only; the page never shows a payload.

const STATUS_TEXT: Record<string, string> = {
  delivered: 'Delivered',
  failed: 'Failed',
  skipped: 'Skipped'
};

const REPLAY_NOTICE: Record<string, { role: 'status' | 'alert'; text: string }> = {
  queued: {
    role: 'status',
    text: 'Replay queued. The result shows here once the worker sends it.'
  },
  stale: {
    role: 'alert',
    text: 'That push was already replayed or has a newer attempt. Nothing was sent.'
  },
  forbidden: { role: 'alert', text: 'Only a Kynetic admin can replay a push.' },
  failed: { role: 'alert', text: 'The replay could not be queued. Try again.' }
};

function reason(row: HookDeliveryRow): string {
  if (row.status === 'skipped') return row.skipReason ?? '';
  if (row.status === 'failed') return row.httpStatus ? `HTTP ${row.httpStatus}` : 'No response';
  return row.httpStatus ? `HTTP ${row.httpStatus}` : '';
}

export function DeliveriesPanel(props: {
  tenantId: string;
  deliveries: HookDeliveryRow[];
  failuresLastHour: number;
  alerting: boolean;
  replay?: string;
}) {
  const { tenantId, deliveries, failuresLastHour, alerting } = props;
  const last = deliveries[0] ?? null;
  const notice = props.replay ? REPLAY_NOTICE[props.replay] : undefined;
  return (
    <section
      id='deliveries'
      aria-labelledby='deliveries-title'
      className='mt-10 grid max-w-3xl gap-4'
    >
      <h2 id='deliveries-title' className='text-lg font-medium'>
        n8n deliveries
      </h2>
      {notice && <p role={notice.role}>{notice.text}</p>}
      {alerting && (
        <p role='alert' className='rounded border border-destructive p-3'>
          {failuresLastHour} pushes failed in the last hour. Check that n8n is up and the URL and
          secret match, then replay the failed pushes.
        </p>
      )}
      <p>
        Last delivery:{' '}
        {last
          ? `${STATUS_TEXT[last.status] ?? last.status} · ${last.eventName} · ${last.createdAt}`
          : 'None yet'}
      </p>
      {deliveries.length === 0 ? (
        <p className='text-sm text-muted-foreground'>
          No events have been pushed to n8n for this client.
        </p>
      ) : (
        <ul className='grid gap-2'>
          {deliveries.map((row) => (
            <li
              key={row.id}
              className='flex flex-wrap items-center justify-between gap-2 rounded border p-3'
            >
              <div className='grid gap-0.5'>
                <span className='font-medium'>{row.eventName}</span>
                <span className='text-sm text-muted-foreground'>
                  {STATUS_TEXT[row.status] ?? row.status}
                  {reason(row) ? ` · ${reason(row)}` : ''} · attempt {row.attempt} · {row.createdAt}
                  {row.replayedAt ? ` · replayed ${row.replayedAt}` : ''}
                </span>
              </div>
              {row.canReplay && (
                <form action={replayHookDeliveryAction.bind(null, tenantId, row.id)}>
                  <button
                    className='min-h-11 rounded border px-4'
                    type='submit'
                    aria-label={`Replay ${row.eventName} push`}
                  >
                    Replay
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
