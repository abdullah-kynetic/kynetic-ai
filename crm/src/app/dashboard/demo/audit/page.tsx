import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { AUDIT_FIELDS } from '@/server/demo/sample-remodeling-content';
import { demoContext } from '../_lib/context';

export const dynamic = 'force-dynamic';

/** D08: the eight audit numbers. Sample values by default, blank with ?blank=1. Nothing is saved and there is no price. */
export default async function DemoAuditPage({
  searchParams
}: {
  searchParams: Promise<{ blank?: string }>;
}) {
  await demoContext();
  const blank = (await searchParams).blank === '1';
  return (
    <PageContainer
      pageTitle='The audit numbers'
      pageDescription='The eight numbers we ask for on the audit call.'
    >
      <p className='text-muted-foreground text-sm' data-testid='audit-note'>
        {blank
          ? 'Blank form. Nothing here is saved.'
          : 'Sample values, shown as sample. Nothing here is saved.'}{' '}
        <a className='underline' href={blank ? '?' : '?blank=1'}>
          {blank ? 'Show the sample values' : 'Show a blank form'}
        </a>
      </p>
      <fieldset className='mt-4 grid gap-3 sm:grid-cols-2' data-testid='audit-fields'>
        <legend className='sr-only'>Audit numbers</legend>
        {AUDIT_FIELDS.map((f) => (
          <div
            key={f.key}
            className='bg-card grid gap-1 rounded-[var(--radius-card)] border p-4'
            data-testid={`audit-field-${f.key}`}
          >
            <label htmlFor={`audit-${f.key}`} className='text-sm font-medium'>
              {f.label}
              {blank ? null : <span className='text-muted-foreground font-normal'> (sample)</span>}
            </label>
            <div className='flex items-center gap-2'>
              <input
                id={`audit-${f.key}`}
                name={f.key}
                type='number'
                inputMode='decimal'
                step={f.step ?? '1'}
                min='0'
                defaultValue={blank ? undefined : f.sample}
                className='bg-background h-11 w-full min-w-0 rounded-md border px-3 text-sm tabular-nums'
              />
              {f.suffix ? <span className='text-muted-foreground text-sm'>{f.suffix}</span> : null}
            </div>
            <p className='text-muted-foreground text-xs'>{f.hint}</p>
          </div>
        ))}
      </fieldset>
    </PageContainer>
  );
}
