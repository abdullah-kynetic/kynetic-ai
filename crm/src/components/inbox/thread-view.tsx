// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { cn } from '@/lib/utils';
import type { ThreadMessage } from '@/server/inbox';

const when = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short'
});
const STATUS: Record<string, string> = {
  queued: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  failed: 'Not sent',
  received: 'Received'
};

export function ThreadView({
  messages,
  mediaViewing = false
}: {
  messages: ThreadMessage[];
  mediaViewing?: boolean;
}) {
  if (messages.length === 0)
    return <p className='text-muted-foreground p-4 text-sm'>No messages yet.</p>;
  return (
    <ol aria-label='Messages' aria-live='polite' className='flex flex-col gap-4 p-4'>
      {messages.map((m) => {
        const out = m.direction === 'outbound';
        return (
          <li key={m.id} className='flex flex-col'>
            <Bubble align={out ? 'end' : 'start'}>
              <BubbleContent tone={out ? 'out' : 'in'}>
                <span className='sr-only'>{out ? 'You: ' : 'Them: '}</span>
                {m.body}
                {m.hasMedia && mediaViewing && (
                  <span className='mt-1 flex flex-wrap gap-1'>
                    {m.media.map((t, i) => (
                      <span
                        key={i}
                        className='border-border bg-background text-foreground rounded border px-2 py-1 text-xs'
                      >
                        {t.label} (preview not stored yet)
                      </span>
                    ))}
                  </span>
                )}
                {m.hasMedia && !mediaViewing && (
                  <em className='mt-1 block text-xs'>
                    Picture received. Viewing pictures is not available yet.
                  </em>
                )}
              </BubbleContent>
              <span
                className={cn(
                  'text-xs',
                  m.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                )}
              >
                <time dateTime={m.createdAt}>{when.format(new Date(m.createdAt))}</time>
                {out && ` · ${STATUS[m.status] ?? m.status}`}
                {m.errorMessage && ` · ${m.errorMessage}`}
              </span>
            </Bubble>
          </li>
        );
      })}
    </ol>
  );
}
