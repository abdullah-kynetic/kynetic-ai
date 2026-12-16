import { getEnv } from '@/server/env';
import { unsubscribePageContext } from '@/server/email';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Unsubscribe', robots: { index: false, follow: false } };

// SPEC-6-04. A GET never unsubscribes; the button posts. Works without JavaScript.
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ctx = await unsubscribePageContext(getEnv().EMAIL_UNSUB_SECRET, token);
  return (
    <main id='main-content' className='bg-background min-h-svh px-4 py-10'>
      <div className='bg-card mx-auto grid max-w-md gap-5 rounded-[var(--radius-card)] border p-5 sm:p-8'>
        {ctx ? (
          <>
            <h1 className='text-[24px]/[1.2] font-medium'>Stop emails from {ctx.businessName}?</h1>
            <p>
              You will no longer get marketing email at {ctx.maskedAddress}. You will still get
              messages about appointments and service you asked for.
            </p>
            <form method='post' action={`/api/email/unsubscribe?t=${encodeURIComponent(token)}`}>
              <input type='hidden' name='confirm' value='1' />
              <button
                type='submit'
                className='bg-primary text-primary-foreground min-h-12 w-full rounded-md px-4 font-medium'
              >
                Unsubscribe
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className='text-[24px]/[1.2] font-medium'>This link is not valid</h1>
            <p>
              If you keep getting email you do not want, reply to the email or contact the business
              that sent it.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
