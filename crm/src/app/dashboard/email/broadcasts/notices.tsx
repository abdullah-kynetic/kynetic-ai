import { NoAccess } from '@/components/ui/states';

/** SPEC-6-02 section 10 "Flag off": shown on every broadcast screen while sending is off. */
export function SendingOffBanner({ on }: { on: boolean }) {
  if (on) return null;
  return (
    <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
      Sending is off in this environment. You can build and preview.
    </p>
  );
}

/** Success or failure of the last form post, carried in the address so a reload keeps it. */
export function FormNotice({ saved, error }: { saved?: string; error?: string }) {
  if (error)
    return (
      <p
        role='alert'
        className='rounded-[var(--radius-card)] border border-destructive p-3 text-sm text-destructive'
      >
        {error}
      </p>
    );
  const text: Record<string, string> = {
    audience: 'Audience saved.',
    content: 'Content saved.',
    test: 'Test email sent to you.',
    scheduled: 'Broadcast scheduled.',
    paused: 'Broadcast paused.',
    resumed: 'Broadcast resumed.',
    cancelled: 'Broadcast cancelled.'
  };
  if (saved && text[saved])
    return (
      <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
        {text[saved]}
      </p>
    );
  return null;
}

export function NoPermission() {
  return (
    <NoAccess
      title='Broadcasts are for the account owner'
      description='Ask the account owner to send broadcasts.'
    />
  );
}

export function ModuleOff() {
  return (
    <NoAccess
      title='Email marketing is off'
      description='Email marketing is not on for your account.'
    />
  );
}
