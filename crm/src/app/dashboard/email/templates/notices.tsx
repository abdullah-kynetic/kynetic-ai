import { NoAccess } from '@/components/ui/states';

// SPEC-6-05 section 10 banners and notices, shared by the list and the editor.

export function SendingOffBanner({ on }: { on: boolean }) {
  if (on) return null;
  return (
    <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
      Sending is off in this environment; you can still edit and preview.
    </p>
  );
}

export function ReadOnlyBanner() {
  return (
    <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
      You can look at templates. Only the account owner can change them.
    </p>
  );
}

export function TemplateNotice({ saved, error }: { saved?: string; error?: string }) {
  if (error)
    return (
      <p
        role='alert'
        className='rounded-[var(--radius-card)] border border-destructive p-3 text-sm text-destructive'
      >
        {error}
      </p>
    );
  if (saved === 'archived')
    return (
      <p role='status' className='rounded-[var(--radius-card)] border p-3 text-sm'>
        Template archived.
      </p>
    );
  return null;
}

export function ModuleOff() {
  return (
    <NoAccess
      title='Email marketing is off'
      description='Email marketing is not on for your account.'
    />
  );
}
