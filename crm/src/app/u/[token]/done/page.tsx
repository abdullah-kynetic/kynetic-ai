import { getEnv } from '@/server/env';
import { unsubscribePageContext } from '@/server/email';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Unsubscribed', robots: { index: false, follow: false } };

export default async function UnsubscribeDonePage({
  params
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const ctx = await unsubscribePageContext(getEnv().EMAIL_UNSUB_SECRET, token);
  return (
    <main id='main-content' className='bg-background min-h-svh px-4 py-10'>
      <div className='bg-card mx-auto grid max-w-md gap-4 rounded-[var(--radius-card)] border p-5 sm:p-8'>
        {ctx ? (
          <>
            <h1 className='text-[24px]/[1.2] font-medium'>You are unsubscribed</h1>
            <p>You are unsubscribed from {ctx.businessName} marketing email.</p>
          </>
        ) : (
          <h1 className='text-[24px]/[1.2] font-medium'>This link is not valid</h1>
        )}
      </div>
    </main>
  );
}
