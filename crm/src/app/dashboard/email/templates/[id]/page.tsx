import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { parseTemplateBlocks, type TemplateKind } from '@/server/email/template-blocks';
import { getTemplate } from '@/server/email/templates';
import { isModuleEnabled } from '@/server/modules';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { archiveTemplateAction } from '../actions';
import { ModuleOff, ReadOnlyBanner, SendingOffBanner } from '../notices';
import { templatePageContext } from '../shared';
import { TemplateEditor } from './editor';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Email template',
  robots: { index: false, follow: false }
};

// SPEC-6-05 section 10: the editor. Blocks column and preview side by side on a wide screen, stacked
// on a phone. The preview is a sandboxed iframe with no scripts.

export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, page] = await Promise.all([params, templatePageContext()]);
  if (page.kind === 'signed_out') redirect('/sign-in');
  if (page.kind === 'no_client')
    return (
      <PageContainer pageTitle='Email template' access={false}>
        {null}
      </PageContainer>
    );
  if (!(await isModuleEnabled(page.ctx, 'email_marketing')))
    return (
      <PageContainer pageTitle='Email template'>
        <ModuleOff />
      </PageContainer>
    );
  const t = await getTemplate(page.ctx, id);
  if (!t || t.archivedAt) notFound();
  const kind = (t.kind === 'system' ? 'system' : 'marketing') as TemplateKind;
  const parsed = parseTemplateBlocks(kind, t.blocks);
  // a stored template always parsed when it was saved; if a rule tightened since, show it as stored
  const blocks = parsed.ok ? parsed.blocks : ((t.blocks ?? []) as never[]);

  return (
    <PageContainer
      pageTitle={t.name}
      pageDescription={t.subject}
      pageHeaderAction={
        <Link
          href='/dashboard/email/templates'
          className='inline-flex min-h-11 items-center text-sm underline underline-offset-4'
        >
          All templates
        </Link>
      }
    >
      <SendingOffBanner on={page.sendingOn} />
      {page.canEdit ? null : <ReadOnlyBanner />}
      <TemplateEditor
        initial={{
          id: t.id,
          version: t.version,
          name: t.name,
          kind,
          subject: t.subject,
          preheader: t.preheader ?? '',
          blocks
        }}
        canEdit={page.canEdit}
        email={page.email}
      />
      {page.canEdit ? (
        <form action={archiveTemplateAction.bind(null, t.id)} className='mt-2'>
          <Button type='submit' variant='outline'>
            Archive template
          </Button>
        </form>
      ) : null}
    </PageContainer>
  );
}
