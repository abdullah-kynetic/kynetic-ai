import { BookingPageView } from '../page-view';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Book an appointment', robots: { index: false, follow: false } };

export default async function BookServicePage({
  params,
  searchParams
}: {
  params: Promise<{ tenantSlug: string; serviceSlug: string }>;
  searchParams: Promise<{ l?: string }>;
}) {
  const [p, q] = await Promise.all([params, searchParams]);
  return <BookingPageView slug={p.tenantSlug} serviceSlug={p.serviceSlug} closeToken={q.l} />;
}
