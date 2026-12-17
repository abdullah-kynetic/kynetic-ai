import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { ForbiddenError } from '@/server/auth';
import { getEnv } from '@/server/env';
import { AppError } from '@/server/errors';
import { canEditForms, getFormEditor } from '@/server/forms';
import { FIELD_TYPES, MAPS_TO } from '@/server/forms/definition';
import { ModuleDisabledError } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { FormsOff } from '../forms-off';
import { FormBuilder } from './form-builder';

// SPEC-5-01 section 10: one form in the builder.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Edit form', robots: { index: false, follow: false } };

const TYPE_LABEL: Record<(typeof FIELD_TYPES)[number], string> = {
  text: 'Short answer',
  textarea: 'Long answer',
  phone: 'Phone number',
  email: 'Email address',
  select: 'Pick one',
  multiselect: 'Pick any',
  date: 'Date',
  file: 'Photos or files'
};

const MAPS_LABEL: Record<(typeof MAPS_TO)[number], string> = {
  firstName: 'First name',
  lastName: 'Last name',
  phone: 'Phone',
  email: 'Email',
  serviceType: 'Service',
  projectType: 'Project type',
  budget: 'Budget',
  message: 'Message',
  'address.line1': 'Street address',
  'address.city': 'City',
  'address.region': 'State',
  'address.postalCode': 'ZIP code',
  businessState: 'Business state'
};

export default async function FormEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, cookieStore, requestHeaders] = await Promise.all([params, cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) {
    return (
      <PageContainer pageTitle='Edit form' access={false}>
        {null}
      </PageContainer>
    );
  }
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  let data;
  try {
    data = await getFormEditor(ctx, id);
  } catch (err) {
    if (err instanceof ModuleDisabledError) return <FormsOff />;
    if (err instanceof ForbiddenError) {
      return (
        <PageContainer pageTitle='Edit form' access={false}>
          {null}
        </PageContainer>
      );
    }
    if (err instanceof AppError && err.code === 'NOT_FOUND') notFound();
    throw err;
  }
  const publicUrl = data.tenantSlug
    ? `${getEnv().APP_BASE_URL.replace(/\/$/, '')}/f/${data.tenantSlug}/${data.form.slug}`
    : null;

  return (
    <PageContainer
      pageTitle={data.form.name}
      pageDescription='Change the questions, then publish. Published versions never change.'
      pageHeaderAction={
        <Link className='underline' href={`/dashboard/leads/forms/${data.form.id}/submissions`}>
          Submissions
        </Link>
      }
    >
      <FormBuilder
        formId={data.form.id}
        canEdit={canEditForms(shell.role)}
        publicUrl={publicUrl}
        initial={{
          name: data.form.name,
          successMessage: data.form.successMessage,
          allowedEmbedOrigins: data.form.allowedEmbedOrigins,
          fields: data.definition.fields.map((f) => ({
            key: f.key,
            type: f.type,
            label: f.label,
            helpText: f.helpText,
            required: f.required,
            mapsTo: f.mapsTo,
            options: f.options,
            allowPdf: f.allowPdf,
            maxFiles: f.maxFiles,
            maxLength: f.maxLength
          })),
          consentKeys: data.definition.consent.blocks.map((b) => b.wordingKey),
          logic: data.definition.logic,
          antispam: data.definition.antispam
        }}
        version={data.version}
        isDraft={data.isDraft}
        publishedVersion={data.publishedVersion}
        wordings={data.wordings}
        fieldTypes={FIELD_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))}
        mapsTo={MAPS_TO.map((m) => ({ value: m, label: MAPS_LABEL[m] }))}
      />
    </PageContainer>
  );
}
