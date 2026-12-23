import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import PageContainer from '@/components/agency/page';
import { AgencySubmitButton as Button } from '@/components/agency/motion';
import { Input } from '@/components/ui/input';
import { decideAdminAccess } from '@/server/admin';
import { ensurePhase1Catalog, listPricingCatalog } from '@/server/agency/pricing';
import { readinessFor, readinessLabel } from '@/server/agency/catalog-readiness';
import { getLatestAuditInputs } from '@/server/agency/audit-inputs';
import { AppError } from '@/server/errors';
import { ModuleDisabledError } from '@/server/modules';
import { getAgencyProposal } from '@/server/proposals';
import {
  buildCatalogQuote,
  type CatalogQuoteResult
} from '@/server/proposals/catalog-quote-service';
import { CONSENT_LABEL } from '@/server/proposals/consent-flag';
import { LIST_PRICE_NOTE } from '@/server/proposals/lines';
import { isViewingAs } from '../../../../view-as-guard';
import { recordOverridesAction } from './actions';
import { readQuoteForm } from './quote-params';
export const dynamic = 'force-dynamic';

const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const dollars = (cents: number | undefined) => (cents === undefined ? '' : String(cents / 100));

export default async function ProposalPricingPage({
  params,
  searchParams
}: {
  params: Promise<{ proposalId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const caller = { id: access.user.id, kyneticRole: access.role };
  const { proposalId } = await params;
  const q = await searchParams;
  const data = await getAgencyProposal(caller, proposalId).catch((error: unknown) => {
    if (error instanceof ModuleDisabledError) forbidden();
    if (error instanceof AppError && ['NOT_FOUND', 'VALIDATION_FAILED'].includes(error.code))
      notFound();
    throw error;
  });
  const dealId = data.proposal.dealId;
  await ensurePhase1Catalog(caller);
  const [catalog, audit] = await Promise.all([
    listPricingCatalog(caller),
    getLatestAuditInputs(caller, { dealId })
  ]);
  const src = new URLSearchParams();
  for (const [k, v] of Object.entries(q))
    for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) src.append(k, one);
  const form = readQuoteForm(src, { dealId });
  let quote: CatalogQuoteResult | null = null;
  let problem: string | null = null;
  if (audit && form.systemKeys.length > 0) {
    try {
      quote = await buildCatalogQuote(caller, form);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      problem = error.message || 'These prices could not be worked out.';
    }
  }
  const picked = new Set(form.systemKeys);
  const ovr = (key: string) => form.overrides.find((o) => o.key === key);
  return (
    <PageContainer
      pageTitle='Price the systems'
      pageDescription={`Agency deal: ${data.dealTitle}. Nothing here is sent to a client.`}
    >
      <nav aria-label='Proposal navigation' className='mb-5 flex flex-wrap gap-4'>
        <Link
          href={`/admin/sales/proposals/${proposalId}`}
          className='inline-flex min-h-11 items-center underline'
        >
          Back to the proposal draft
        </Link>
        <Link
          href={`/admin/agency/audit-inputs?dealId=${dealId}`}
          className='inline-flex min-h-11 items-center underline'
        >
          Audit numbers
        </Link>
      </nav>
      {!audit ? (
        <p role='status' className='agency-notice'>
          Save the audit numbers for this deal first. Prices come from them.
        </p>
      ) : (
        <p className='agency-notice'>
          Priced from audit numbers version {audit.version}. {audit.locations} location
          {audit.locations === 1 ? '' : 's'}
          {audit.founder ? ', founder pricing' : ''}.
        </p>
      )}
      <form method='get' className='agency-form grid gap-4'>
        <fieldset className='grid gap-2'>
          <legend className='font-medium'>Systems in this proposal</legend>
          {catalog.map((item) => {
            const r = readinessFor(item.key);
            return (
              <div key={item.id} className='grid gap-1 rounded border p-3'>
                <label htmlFor={`sys-${item.key}`} className='flex min-h-11 items-center gap-2'>
                  <input
                    id={`sys-${item.key}`}
                    type='checkbox'
                    name='system'
                    value={item.key}
                    defaultChecked={picked.has(item.key)}
                  />
                  <span>
                    {item.name} · {usd(item.setupCents)} setup · {usd(item.monthlyCents)} a month
                    {item.status === 'draft' ? ' · Draft price' : ''}
                  </span>
                </label>
                <p className='text-sm'>
                  {readinessLabel(r)}
                  {item.needsConsent ? ` · ${CONSENT_LABEL}` : ''}
                </p>
                {picked.has(item.key) ? (
                  <div className='grid gap-2 sm:grid-cols-3'>
                    <label htmlFor={`ovs-${item.key}`}>
                      Setup override (USD, optional)
                      <Input
                        id={`ovs-${item.key}`}
                        name={`ovs_${item.key}`}
                        type='number'
                        min='0'
                        step='0.01'
                        defaultValue={dollars(ovr(item.key)?.setupCents)}
                      />
                    </label>
                    <label htmlFor={`ovm-${item.key}`}>
                      Monthly override (USD, optional)
                      <Input
                        id={`ovm-${item.key}`}
                        name={`ovm_${item.key}`}
                        type='number'
                        min='0'
                        step='0.01'
                        defaultValue={dollars(ovr(item.key)?.monthlyCents)}
                      />
                    </label>
                    <label htmlFor={`ovr-${item.key}`}>
                      Reason for the override
                      <Input
                        id={`ovr-${item.key}`}
                        name={`ovr_${item.key}`}
                        defaultValue={ovr(item.key)?.reason ?? ''}
                      />
                    </label>
                  </div>
                ) : null}
              </div>
            );
          })}
        </fieldset>
        <label htmlFor='pr-term'>
          Contract term
          <select id='pr-term' name='term' defaultValue={form.term} className='block min-h-11'>
            <option value='minimum'>Minimum term, then month to month</option>
            <option value='6'>6 months</option>
            <option value='12'>12 months</option>
          </select>
        </label>
        <label htmlFor='pr-consent' className='flex min-h-11 items-center gap-2'>
          <input
            id='pr-consent'
            type='checkbox'
            name='consent'
            value='yes'
            defaultChecked={form.consentOnFile}
          />
          Documented consent for the past leads is on file
        </label>
        <Button type='submit'>Show prices</Button>
      </form>
      {problem ? (
        <p role='alert' className='mt-4'>
          {problem}
        </p>
      ) : null}
      {q.recorded ? (
        <p role='status' className='mt-4'>
          Recorded {String(q.recorded)} override{q.recorded === '1' ? '' : 's'} in the audit log.
        </p>
      ) : null}
      {q.error ? (
        <p role='alert' className='mt-4'>
          The overrides were not recorded. Each needs a reason of at least three characters.
        </p>
      ) : null}
      {quote ? (
        <section aria-labelledby='quote-h' className='agency-panel mt-6 space-y-4'>
          <h2 id='quote-h' className='font-medium'>
            Prices for this proposal
          </h2>
          {quote.flags.map((f) => (
            <p key={f.key} role='alert' className='rounded border p-3'>
              {f.message}
            </p>
          ))}
          {quote.valueFlag ? (
            <p role='alert' className='rounded border p-3'>
              Flag for Abdullah: after the return check a price is below its floor.
            </p>
          ) : null}
          <table className='w-full text-left'>
            <caption className='sr-only'>Setup and monthly price for each chosen system</caption>
            <thead>
              <tr>
                <th scope='col'>System</th>
                <th scope='col'>Setup</th>
                <th scope='col'>Monthly</th>
                <th scope='col'>Source</th>
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((l) => (
                <tr key={l.key}>
                  <th scope='row'>
                    {l.name}
                    {l.draft ? ' (draft price)' : ''}
                  </th>
                  <td>{usd(l.setupCents)}</td>
                  <td>{usd(l.monthlyCents)}</td>
                  <td>{l.source === 'override' ? 'Hand override' : 'Audit formula'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope='row'>Subtotal</th>
                <td>{usd(quote.subtotal.setupCents)}</td>
                <td>{usd(quote.subtotal.monthlyCents)}</td>
                <td>Before discounts</td>
              </tr>
            </tfoot>
          </table>
          <dl className='grid gap-1'>
            {quote.locations > 1 ? (
              <>
                <dt>Locations</dt>
                <dd>{quote.locations}, extra-location amounts are already in the lines.</dd>
              </>
            ) : null}
            {quote.founderPercent !== null ? (
              <>
                <dt>Founder pricing</dt>
                <dd>
                  {quote.founderPercent}% off setup and monthly, locked while they stay a partner.
                </dd>
              </>
            ) : null}
            {quote.final.termDiscountPercent > 0 ? (
              <>
                <dt>Term discount</dt>
                <dd>{quote.final.termDiscountPercent}% off the monthly fee only.</dd>
              </>
            ) : null}
            <dt>Setup to pay</dt>
            <dd>{usd(quote.final.setupCents)}</dd>
            <dt>Monthly fee</dt>
            <dd>{usd(quote.final.monthlyCents)}</dd>
          </dl>
          <ul>
            {quote.schedule.map((s) => (
              <li key={s.label}>
                {s.label}: {usd(s.cents)}
                {s.refundable ? '' : ' (non-refundable)'}
              </li>
            ))}
          </ul>
          <p>{LIST_PRICE_NOTE}</p>
          <p>{quote.firstHalfLine}</p>
          <p>{quote.estimateLine}</p>
          {quote.overridden.length > 0 ? (
            <form action={recordOverridesAction}>
              <input type='hidden' name='proposalId' value={proposalId} />
              <input type='hidden' name='dealId' value={dealId} />
              {[...src.entries()].map(([k, v], i) => (
                <input key={`${k}-${i}`} type='hidden' name={k} value={v} />
              ))}
              <Button type='submit' variant='outline'>
                Record overrides in the audit log
              </Button>
            </form>
          ) : null}
        </section>
      ) : null}
    </PageContainer>
  );
}
