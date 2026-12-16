import { BookingPageView } from './page-view';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Book an appointment', robots: { index: false, follow: false } };

export default async function BookPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  return <BookingPageView slug={(await params).tenantSlug} />;
}
