import { BookingPageView } from '../page-view';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Book an appointment', robots: { index: false, follow: false } };

export default async function BookServicePage({
  params
}: {
  params: Promise<{ tenantSlug: string; serviceSlug: string }>;
}) {
  const p = await params;
  return <BookingPageView slug={p.tenantSlug} serviceSlug={p.serviceSlug} />;
}
