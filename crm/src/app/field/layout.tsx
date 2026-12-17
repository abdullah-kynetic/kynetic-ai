import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { FieldHeader } from '@/components/field/field-header';
import { PwaProvider, ServiceWorkerRegistrar } from '@/components/pwa/pwa-provider';
import { getEnv } from '@/server/env';
import { FieldProvider } from '@/components/field/field-provider';
import { clientUserScope } from '@/server/pwa/scope';
import { requireFieldMode, FIELD_OFF } from '@/server/field';
import { UnauthenticatedError } from '@/server/auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Field', robots: { index: false, follow: false } };

// SPEC-6-08. Phone first screens, standalone friendly. No customer data is rendered here: the day list is
// fetched by the page so the shell can be saved by the service worker and opened offline.
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  let ctx;
  try {
    ctx = await clientUserScope(await headers());
  } catch (err) {
    if (err instanceof UnauthenticatedError) redirect('/sign-in?next=/field');
    return <Notice text='You do not have access to field mode.' />;
  }
  try {
    await requireFieldMode(ctx);
  } catch {
    return <Notice text={FIELD_OFF} />;
  }
  return (
    <PwaProvider enabled={getEnv().PWA_ENABLED}>
      <FieldProvider userId={ctx.userId} tenantId={ctx.tenantId}>
        <ServiceWorkerRegistrar enabled={getEnv().PWA_ENABLED} />
        <div className='bg-background text-foreground mx-auto min-h-dvh max-w-xl pb-[env(safe-area-inset-bottom)]'>
          <FieldHeader />
          <main>{children}</main>
        </div>
      </FieldProvider>
    </PwaProvider>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <main className='mx-auto flex min-h-dvh max-w-xl items-center justify-center p-6 text-center'>
      <p role='status'>{text}</p>
    </main>
  );
}
