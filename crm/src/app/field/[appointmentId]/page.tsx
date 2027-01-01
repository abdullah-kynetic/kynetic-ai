import { notFound } from 'next/navigation';
import { VisitScreen } from '@/components/field/visit-screen';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function VisitPage({
  params
}: {
  params: Promise<{ appointmentId: string }>;
}) {
  const { appointmentId } = await params;
  if (!UUID.test(appointmentId)) notFound();
  return (
    <>
      <h1 className='sr-only'>Visit</h1>
      <VisitScreen appointmentId={appointmentId} />
    </>
  );
}
