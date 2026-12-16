'use client';
import { useOnline } from './use-online';

/** SPEC-6-07 section 10. Top bar while the phone has no connection. */
export function OfflineBar({ loadedAt }: { loadedAt?: number | null }) {
  const online = useOnline();
  if (online) return null;
  const when = loadedAt
    ? new Date(loadedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null;
  return (
    <div
      role='status'
      className='bg-muted text-foreground border-border w-full border-b px-4 py-3 text-sm'
    >
      {when ? `You are offline. Showing what was loaded ${when}.` : 'You are offline.'}
    </div>
  );
}
