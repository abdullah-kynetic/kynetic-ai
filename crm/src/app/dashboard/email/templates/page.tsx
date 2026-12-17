import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { STARTERS } from '@/server/email/starters';
import { listTemplates, type EmailTemplate } from '@/server/email/templates';
import { isModuleEnabled } from '@/server/modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createFromStarterAction } from './actions';
import { ModuleOff, ReadOnlyBanner, SendingOffBanner, TemplateNotice } from './notices';
import { templatePageContext, updatedLabel } from './shared';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Email templates',
  robots: { index: false, follow: false }
};

// SPEC-6-05 section 10: the Templates list. A list of cards that works at any width, and on an empty
// account the three ready-made layouts to start from.

const KIND_LABEL: Record<string, string> = { marketing: 'Marketing', system: 'System' };

function StarterButtons() {
  return (
    <ul className='flex flex-wrap gap-2' aria-label='Ready-made layouts'>
      {STARTERS.map((s) => (
        <li key={s.key}>
          <form action={createFromStarterAction.bind(null, s.key)}>
            <Button type='submit' variant='outline'>
              Start from {s.label}
            </Button>
          </form>
        </li>
      ))}
    </ul>
  );
}

export default async function TemplatesPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const [query, page] = await Promise.all([searchParams, templatePageContext()]);
  if (page.kind === 'signed_out') redirect('/sign-in');
  if (page.kind === 'no_client')
    return (
      <PageContainer pageTitle='Email templates' access={false}>
        {null}
      </PageContainer>
    );

  if (!(await isModuleEnabled(page.ctx, 'email_marketing')))
    return (
      <PageContainer pageTitle='Email templates'>
        <ModuleOff />
      </PageContainer>
    );
  const rows: EmailTemplate[] = await listTemplates(page.ctx);

  return (
    <PageContainer
      pageTitle='Email templates'
      pageDescription='Reusable emails for broadcasts and sequences'
    >
      <SendingOffBanner on={page.sendingOn} />
      {page.canEdit ? null : <ReadOnlyBanner />}
      <TemplateNotice saved={query.saved} error={query.error} />
      {rows.length === 0 ? (
        <EmptyState
          title='No templates yet'
          description='No templates yet. Start from a ready-made layout.'
          action={page.canEdit ? <StarterButtons /> : undefined}
        />
      ) : (
        <>
          <ul className='flex flex-col gap-3' aria-label='Email templates'>
            {rows.map((t) => (
              <li key={t.id} className='rounded-[var(--radius-card)] border bg-card p-4'>
                <div className='flex flex-wrap items-start justify-between gap-2'>
                  <Link
                    className='inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline'
                    href={`/dashboard/email/templates/${t.id}`}
                  >
                    {t.name}
                  </Link>
                  <Badge variant='neutral'>{KIND_LABEL[t.kind] ?? t.kind}</Badge>
                </div>
                <p className='text-muted-foreground text-sm'>{t.subject}</p>
                <p className='mt-1 text-sm'>Updated {updatedLabel(t.updatedAt)}</p>
              </li>
            ))}
          </ul>
          {page.canEdit ? (
            <section aria-labelledby='new-template-title' className='flex flex-col gap-2'>
              <h2 id='new-template-title' className='text-lg font-medium'>
                New template
              </h2>
              <StarterButtons />
            </section>
          ) : null}
        </>
      )}
    </PageContainer>
  );
}
