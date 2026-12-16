import { BookingPageView } from './page-view';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Book an appointment', robots: { index: false, follow: false } };

export default async function BookPage({
  params,
  searchParams
}: {
  params: Promise<{ tenantSlug: string }>;
  searchParams: Promise<{ l?: string }>;
}) {
  const [p, q] = await Promise.all([params, searchParams]);
  return <BookingPageView slug={p.tenantSlug} closeToken={q.l} />;
}
