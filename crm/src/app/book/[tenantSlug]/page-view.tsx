import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { BookingFlow } from '@/components/booking/booking-flow';
import { KYNETIC_ORANGE, deriveBranding, normalizeHex } from '@/lib/branding/color';
import { DemoBanner } from '@/components/demo/demo-banner';
import { loadPublicPage } from '@/server/booking-public';
import { isSampleDemoSlug } from '@/server/demo/sample-remodeling';

/** Shared by /book/[slug] and /book/[slug]/[service]. Unknown, off, suspended and empty pages are all a 404. */
export async function BookingPageView({
  slug,
  serviceSlug,
  closeToken
}: {
  slug: string;
  serviceSlug?: string;
  closeToken?: string;
}) {
  await headers();
  const page = await loadPublicPage({ slug, closeToken });
  if (!page) notFound();
  const services = serviceSlug
    ? page.services.filter((s) => s.slug === serviceSlug)
    : page.services;
  if (services.length === 0) notFound();
  const primary = normalizeHex(page.primaryColor ?? '') ?? KYNETIC_ORANGE;
  const theme = deriveBranding(primary).light;
  return (
    <>
      {isSampleDemoSlug(page.slug) ? <DemoBanner /> : null}
      <main className='mx-auto grid max-w-xl gap-6 p-4 sm:p-8'>
        <header className='grid gap-2'>
          {page.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={page.logoUrl} alt={`${page.name} logo`} className='h-12 w-auto' />
          ) : null}
          <h1 className='text-2xl font-semibold'>{page.headline ?? `Book with ${page.name}`}</h1>
          {page.intro ? <p>{page.intro}</p> : null}
        </header>
        <BookingFlow
          tenantSlug={page.slug}
          closeToken={closeToken}
          businessName={page.name}
          businessPhone={page.phone}
          timezone={page.timezone}
          showPhone={page.showPhone}
          requirePhone={page.requirePhone}
          smsConsentText={page.smsConsentText}
          confirmationText={page.confirmationText}
          buttonBg={theme.primary}
          buttonFg={theme.onPrimary}
          services={services.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            durationMinutes: s.durationMinutes,
            intakeQuestions: s.intakeQuestions
          }))}
        />
      </main>
    </>
  );
}
