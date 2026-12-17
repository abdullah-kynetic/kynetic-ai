import { headers } from 'next/headers';
import { ManageView } from '@/components/booking/manage-view';
import { describeSlot } from '@/components/booking/slots';
import { getLinkView } from '@/server/appointments';
import { getDb } from '@/server/db/client';
import { consumeRateLimit } from '@/server/security/rate-limit';
import { clientIp } from '@/server/security/with-api';
import { cancelByLinkAction, linkSlotsAction, rescheduleByLinkAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Your appointment',
  robots: { index: false, follow: false },
  referrer: 'no-referrer'
};

const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

// SPEC-2-03 manage page. Opening it never changes anything (A6). Unknown, expired and revoked links
// all get the same page (A7), so a link reveals nothing about any other appointment.
export default async function ManagePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await headers();
  const ip = clientIp(new Request('http://local.invalid/', { headers: h }));
  const hit = await consumeRateLimit(
    getDb(),
    { name: 'booking_link_page', limit: 30, windowSeconds: 60 },
    ip
  );
  if (!hit.allowed) {
    return (
      <Shell>
        <p role='alert'>
          Too many tries from this connection. Wait a minute and open the link again.
        </p>
      </Shell>
    );
  }
  const view = TOKEN.test(token) ? await getLinkView(token) : null;
  if (!view || view.purpose !== 'manage') {
    return (
      <Shell>
        <h1 className='text-2xl font-semibold'>This link no longer works</h1>
        <p>Call the business to change your appointment.</p>
      </Shell>
    );
  }
  return (
    <Shell>
      <header className='grid gap-2'>
        {view.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={view.logoUrl} alt={`${view.businessName} logo`} className='h-12 w-auto' />
        ) : null}
        <p className='text-sm text-muted-foreground'>{view.businessName}</p>
        <h1 className='text-2xl font-semibold'>Your appointment</h1>
      </header>
      <ManageView
        businessName={view.businessName}
        phone={view.phone}
        timezone={view.timezone}
        serviceName={view.serviceName}
        when={describeSlot(view.startsAt, view.timezone)}
        status={view.status}
        past={view.status === 'scheduled' && !view.canChange}
        canChange={view.canChange}
        canReschedule={view.canReschedule}
        cancelAction={cancelByLinkAction.bind(null, token)}
        rescheduleAction={rescheduleByLinkAction.bind(null, token)}
        slotsAction={linkSlotsAction.bind(null, token)}
      />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className='mx-auto grid max-w-xl gap-6 p-4 sm:p-8'>{children}</main>;
}
