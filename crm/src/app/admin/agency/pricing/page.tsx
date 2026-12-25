import PageContainer from '@/components/agency/page';
import { AgencySubmitButton as Button } from '@/components/agency/motion';
import { Input } from '@/components/ui/input';
import { getAgencyWorkspace } from '@/server/agency';
import {
  ensurePhase1Catalog,
  getPricingSettings,
  listPricingCatalog,
  type CatalogItem
} from '@/server/agency/pricing';
import { readinessFor, readinessLabel } from '@/server/agency/catalog-readiness';
import {
  MANAGED_AI_TEAM_NOTE,
  PLACEMENT_LABEL,
  PLACEMENT_ORDER
} from '@/server/agency/catalog-placement';
import { CONSENT_LABEL } from '@/server/proposals/consent-flag';
import { LIST_PRICE_NOTE } from '@/server/proposals/lines';
import { agencyCaller } from '../caller';
import { AgencyWorkspaceMissing } from '../workspace-missing';
import {
  saveCatalogItemAction,
  savePricingSettingsAction,
  setCatalogStatusAction
} from './actions';
export const dynamic = 'force-dynamic';

const SETTING_FIELDS = [
  ['floorPercent', 'Price floor (percent of the anchor)'],
  ['ratioCapPercent', 'Ratio cap (percent of the anchor; empty = no cap)'],
  ['founderPercent', 'Founder discount (percent)'],
  ['founderSlots', 'Founder slots (first clients)'],
  ['extraLocationSetupPercent', 'Extra location, setup (percent added)'],
  ['extraLocationMonthlyPercent', 'Extra location, monthly (percent added)'],
  ['termDiscount6Percent', '6-month term discount (percent off monthly)'],
  ['termDiscount12Percent', '12-month term discount (percent off monthly)'],
  ['tenXMultiple', 'Return check multiple (six-month lift vs cost)']
] as const;

const dollars = (c: number | null) => (c === null ? '' : String(c / 100));

function ItemForm({ item }: { item?: CatalogItem }) {
  const k = item?.id ?? 'new';
  return (
    <form action={saveCatalogItemAction} className='agency-form grid gap-2 rounded border p-3'>
      {item ? (
        <input type='hidden' name='id' value={item.id} />
      ) : (
        <label htmlFor={`pr-key-${k}`}>
          Key (letters, digits, underscore)
          <Input id={`pr-key-${k}`} name='key' required pattern='[a-z][a-z0-9_]{1,59}' />
        </label>
      )}
      <label htmlFor={`pr-name-${k}`}>
        System name
        <Input id={`pr-name-${k}`} name='name' required defaultValue={item?.name} />
      </label>
      <label htmlFor={`pr-setup-${k}`}>
        Setup (USD)
        <Input
          id={`pr-setup-${k}`}
          name='setup'
          type='number'
          min='0'
          step='0.01'
          required
          defaultValue={dollars(item?.setupCents ?? 0)}
        />
      </label>
      <label htmlFor={`pr-monthly-${k}`}>
        Managed AI Team, monthly (USD)
        <Input
          id={`pr-monthly-${k}`}
          name='monthly'
          type='number'
          min='0'
          step='0.01'
          required
          defaultValue={dollars(item?.monthlyCents ?? 0)}
        />
      </label>
      <label htmlFor={`pr-as-${k}`}>
        Anchor setup (USD, optional)
        <Input
          id={`pr-as-${k}`}
          name='anchorSetup'
          type='number'
          min='0'
          step='0.01'
          defaultValue={dollars(item?.anchorSetupCents ?? null)}
        />
      </label>
      <label htmlFor={`pr-am-${k}`}>
        Anchor monthly (USD, optional)
        <Input
          id={`pr-am-${k}`}
          name='anchorMonthly'
          type='number'
          min='0'
          step='0.01'
          defaultValue={dollars(item?.anchorMonthlyCents ?? null)}
        />
      </label>
      <label htmlFor={`pr-phase-${k}`}>
        Phase (1 to 3)
        <Input
          id={`pr-phase-${k}`}
          name='phase'
          type='number'
          min='1'
          max='3'
          required
          defaultValue={item?.phase ?? 1}
        />
      </label>
      <label htmlFor={`pr-sort-${k}`}>
        Sort order
        <Input
          id={`pr-sort-${k}`}
          name='sortOrder'
          type='number'
          min='0'
          defaultValue={item?.sortOrder ?? 0}
        />
      </label>
      <label htmlFor={`pr-place-${k}`}>
        Placement
        <select
          id={`pr-place-${k}`}
          name='placement'
          defaultValue={item?.placement ?? 'core'}
          className='border-input h-9 w-full rounded-md border bg-transparent px-2'
        >
          {(Object.keys(PLACEMENT_LABEL) as CatalogItem['placement'][]).map((p) => (
            <option key={p} value={p}>
              {PLACEMENT_LABEL[p]}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={`pr-consent-${k}`}>
        <input
          id={`pr-consent-${k}`}
          type='checkbox'
          name='needsConsent'
          defaultChecked={item?.needsConsent}
        />{' '}
        Needs documented consent
      </label>
      <Button type='submit'>{item ? 'Save system' : 'Add system'}</Button>
    </form>
  );
}

export default async function AgencyPricing() {
  const caller = await agencyCaller();
  if (!(await getAgencyWorkspace(caller))) return <AgencyWorkspaceMissing pageTitle='Pricing' />;
  await ensurePhase1Catalog(caller);
  const [settings, items] = await Promise.all([
    getPricingSettings(caller),
    listPricingCatalog(caller)
  ]);
  const values = settings as unknown as Record<string, number | null>;
  return (
    <PageContainer
      pageTitle='Pricing'
      pageDescription='Every number is an editable draft until you approve it. Nothing here is sent to a client.'
    >
      <section className='agency-panel space-y-3'>
        <h2 className='font-medium'>Pricing rules</h2>
        <form action={savePricingSettingsAction} className='agency-form grid gap-2'>
          {SETTING_FIELDS.map(([name, label]) => (
            <label key={name} htmlFor={`pr-set-${name}`}>
              {label}
              <Input
                id={`pr-set-${name}`}
                name={name}
                type='number'
                min='0'
                required={name !== 'ratioCapPercent'}
                defaultValue={values[name] ?? ''}
              />
            </label>
          ))}
          <label htmlFor='pr-set-founderSlotReturnsOnCancel'>
            <input
              id='pr-set-founderSlotReturnsOnCancel'
              name='founderSlotReturnsOnCancel'
              type='checkbox'
              defaultChecked={settings.founderSlotReturnsOnCancel}
            />{' '}
            A cancelled founder&apos;s slot returns to the pool
          </label>
          <Button type='submit'>Save pricing rules</Button>
        </form>
      </section>
      <section className='agency-panel space-y-3'>
        <h2 className='font-medium'>Phase 1 systems</h2>
        <p>{LIST_PRICE_NOTE}</p>
        <p>{MANAGED_AI_TEAM_NOTE}</p>
        {PLACEMENT_ORDER.map((place) =>
          items.some((i) => i.placement === place) ? (
            <section key={place} className='space-y-3'>
              <h3 className='font-medium'>{PLACEMENT_LABEL[place]}</h3>
              {items
                .filter((i) => i.placement === place)
                .map((item) => (
                  <article key={item.id} className='space-y-2'>
                    <h4>
                      {item.name} · {item.status === 'approved' ? 'Approved' : 'Draft'}
                    </h4>
                    <p>
                      Readiness: {readinessLabel(readinessFor(item.key))}
                      {item.needsConsent ? ` · ${CONSENT_LABEL}` : ''}
                    </p>
                    <ItemForm item={item} />
                    <form action={setCatalogStatusAction}>
                      <input type='hidden' name='id' value={item.id} />
                      <input
                        type='hidden'
                        name='status'
                        value={item.status === 'approved' ? 'draft' : 'approved'}
                      />
                      <Button type='submit' variant='outline'>
                        {item.status === 'approved' ? 'Return to draft' : 'Approve price'}
                      </Button>
                    </form>
                  </article>
                ))}
            </section>
          ) : null
        )}
        {items.length === 0 ? <p>No systems yet. Add the first one below.</p> : null}
        <h3>Add a system</h3>
        <ItemForm />
      </section>
    </PageContainer>
  );
}
