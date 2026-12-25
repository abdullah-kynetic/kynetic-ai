import type { CSSProperties, ReactNode } from 'react';
import { inkOnWhite, readableOn } from '@/server/demo-generator/brand-pull';
import {
  BRAND_LINE,
  CTA_LABEL,
  DEMO_BANNER,
  ESTIMATE_DISCLAIMER
} from '@/server/demo-generator/constants';
import type { CustomValues } from '@/server/demo-generator/custom-values';
import type { Estimate } from '@/server/demo-generator/estimate';
import type { DemoModule, DemoOutputs, SampleMoney } from '@/server/demo-generator/outputs';
import { RoomImage } from './room-image';

// The share page: banner, branded header, proof of the one main problem, the fix, the labeled estimate,
// a soft close. Server component, no scripts, mobile first. It renders only the demo's own values.

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

function Chip({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'brand' }) {
  return (
    <span
      className='ml-1.5 inline-block rounded-full px-2 py-0.5 align-middle text-[11px] font-semibold uppercase tracking-wide'
      style={
        tone === 'brand'
          ? { background: 'var(--d-primary)', color: 'var(--d-on-primary)' }
          : { background: '#eceae6', color: '#4a4540' }
      }
    >
      {children}
    </span>
  );
}

/** A sample dollar amount is never printed without its label. */
export function SampleAmount({ value }: { value: SampleMoney }) {
  return (
    <span>
      {usd(value.amount)}
      <Chip>{value.label}</Chip>
    </span>
  );
}

const NotSent = () => <Chip>Not sent</Chip>;

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-black/10 bg-white p-4 ${className}`}>{children}</div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className='mt-8'>
      <h2 className='mb-3 text-xl font-semibold tracking-tight' style={{ color: 'var(--d-dark)' }}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function ModuleView({ m, v }: { m: DemoModule; v: CustomValues }) {
  switch (m.layout) {
    case 'conversation':
      return (
        <div className='space-y-3'>
          <Card>
            <p className='text-xs font-semibold text-neutral-500'>
              {m.lead.who} · {m.lead.when}
            </p>
            <p className='mt-1'>{m.lead.text}</p>
          </Card>
          <p className='text-sm font-medium'>
            {m.timer.label}: <strong>{m.timer.seconds} seconds</strong>
          </p>
          {m.steps.map((s) => (
            <Card key={s.title}>
              <p className='text-xs font-semibold text-neutral-500'>
                {s.at} · {s.title}
                {s.notSent ? <NotSent /> : null}
              </p>
              <p className='mt-1'>{s.text}</p>
            </Card>
          ))}
        </div>
      );
    case 'timeline':
      return (
        <div>
          <p className='mb-3 text-sm text-neutral-600'>{m.subject}</p>
          <ol className='space-y-3 border-l-2 pl-4' style={{ borderColor: 'var(--d-primary)' }}>
            {m.steps.map((s) => (
              <li key={s.label}>
                <p className='text-sm font-semibold'>
                  {s.label} · {s.channel}
                  {s.notSent ? <NotSent /> : null}
                </p>
                <p className='mt-1 text-neutral-800'>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      );
    case 'reactivation':
      return (
        <div className='space-y-3'>
          <Card>
            <table className='w-full text-left text-sm'>
              <thead>
                <tr className='text-neutral-500'>
                  <th className='py-1 font-medium'>Past customer</th>
                  <th className='py-1 font-medium'>Last job</th>
                  <th className='py-1 font-medium'>Year</th>
                </tr>
              </thead>
              <tbody>
                {m.customers.map((c) => (
                  <tr key={c.name} className='border-t border-black/5'>
                    <td className='py-1.5'>{c.name}</td>
                    <td className='py-1.5'>{c.lastJob}</td>
                    <td className='py-1.5'>{c.year}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card>
            <p className='text-xs font-semibold text-neutral-500'>
              Check-in message
              <NotSent />
            </p>
            <p className='mt-1'>{m.message}</p>
          </Card>
          <Card>
            <p className='text-sm font-semibold'>Recovered revenue view</p>
            <p className='mt-1 text-sm'>
              {m.recovered.jobs} sample jobs booked, <SampleAmount value={m.recovered.amount} />
            </p>
          </Card>
          <button
            type='button'
            disabled
            className='w-full cursor-not-allowed rounded-lg bg-neutral-200 px-4 py-3 text-neutral-500'
          >
            Launch (off in the demo)
          </button>
        </div>
      );
    case 'estimate_request':
      return (
        <div className='space-y-3'>
          <div className='grid gap-3 sm:grid-cols-3'>
            {m.projectTypes.map((p) => (
              <Card key={p.label}>
                <p className='font-semibold'>{p.label}</p>
                <p className='mt-1 text-sm'>
                  <SampleAmount value={p.low} /> to <SampleAmount value={p.high} />
                </p>
              </Card>
            ))}
          </div>
          <Card>
            <p className='text-xs font-semibold text-neutral-500'>
              Request captured (demo only)
              <NotSent />
            </p>
            <p className='mt-1'>{m.captured.summary}</p>
          </Card>
        </div>
      );
    case 'room_preview':
      return (
        <div className='space-y-6'>
          <div className='grid gap-4 md:grid-cols-2'>
            <div>
              <p className='mb-2 text-sm font-semibold'>Your current site</p>
              {m.currentSite.screenshot ? (
                // The screenshot is stored in the demo itself, so nothing loads from the prospect's site.
                // oxlint-disable-next-line next/no-img-element
                <img
                  src={m.currentSite.screenshot}
                  alt={`Screenshot of the current ${v.business.name} website`}
                  className='w-full rounded-lg border border-black/10'
                />
              ) : (
                <div className='flex aspect-[16/10] items-center justify-center rounded-lg border border-dashed border-black/30 bg-neutral-50 p-4 text-center text-sm text-neutral-600'>
                  PLACEHOLDER: screenshot of {m.currentSite.url || 'the current site'}
                </div>
              )}
            </div>
            <div>
              <p className='mb-2 text-sm font-semibold'>The site we built for {v.business.name}</p>
              <Card className='space-y-1'>
                <p className='font-semibold' style={{ color: 'var(--d-ink)' }}>
                  See your room remodeled
                </p>
                <p className='text-sm text-neutral-700'>
                  Pick a room, choose the options you like, and see the preview.
                </p>
              </Card>
            </div>
          </div>
          {m.rooms.map((r) => (
            <div key={r.key}>
              <p className='mb-2 font-semibold'>{r.label}</p>
              <div className='grid gap-3 sm:grid-cols-2'>
                <div>
                  <p className='mb-1 text-xs font-semibold uppercase text-neutral-500'>Before</p>
                  <RoomImage
                    room={r.key === 'bathroom' ? 'bathroom' : 'kitchen'}
                    variant='before'
                    alt={`${r.label}, before (sample image)`}
                  />
                </div>
                <div>
                  <p
                    className='mb-1 text-xs font-semibold uppercase'
                    style={{ color: 'var(--d-ink)' }}
                  >
                    After
                  </p>
                  <RoomImage
                    room={r.key === 'bathroom' ? 'bathroom' : 'kitchen'}
                    variant='after'
                    alt={`${r.label}, after (sample image)`}
                  />
                </div>
              </div>
              <ul className='mt-2 flex flex-wrap gap-2'>
                {r.options.map((o) => (
                  <li
                    key={o}
                    className='rounded-full border border-black/15 bg-white px-3 py-1 text-sm'
                  >
                    {o}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      );
    case 'reviews':
      return (
        <div className='space-y-3'>
          {m.reviews.map((r) => (
            <Card key={r.text}>
              <p className='text-sm font-semibold'>
                {'★'.repeat(r.stars)}
                {'☆'.repeat(5 - r.stars)}
              </p>
              <p className='mt-1 text-neutral-700'>{r.text}</p>
              <p className='mt-3 text-xs font-semibold text-neutral-500'>
                Drafted reply for the owner
                <NotSent />
              </p>
              <p className='mt-1'>{r.draft}</p>
            </Card>
          ))}
        </div>
      );
    case 'ads':
      return (
        <div className='space-y-4'>
          {m.competitorAds.length > 0 ? (
            <div>
              <p className='mb-2 text-sm font-semibold'>Competitor ads running now</p>
              {m.competitorAds.map((a) => (
                <Card key={a.headline} className='mb-2'>
                  <p className='font-semibold'>{a.headline}</p>
                  <p className='text-sm'>{a.text}</p>
                  {a.libraryUrl ? (
                    <a className='text-sm underline' href={a.libraryUrl} rel='noreferrer noopener'>
                      Source
                    </a>
                  ) : null}
                </Card>
              ))}
            </div>
          ) : null}
          <p className='text-sm font-semibold'>Three ads for {v.business.name}</p>
          <div className='grid gap-3 sm:grid-cols-3'>
            {m.customAds.map((a) => (
              <Card key={a.headline}>
                <p className='font-semibold'>{a.headline}</p>
                <p className='mt-1 text-sm'>{a.text}</p>
                <p className='mt-2 text-xs text-neutral-500'>Not published</p>
              </Card>
            ))}
          </div>
        </div>
      );
    case 'compare':
      return (
        <div className='grid gap-3 sm:grid-cols-2'>
          <Card>
            <p className='font-semibold'>Now</p>
            <ul className='mt-2 list-disc pl-5 text-sm'>
              {m.before.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </Card>
          <Card>
            <p className='font-semibold' style={{ color: 'var(--d-ink)' }}>
              With the update
            </p>
            <ul className='mt-2 list-disc pl-5 text-sm'>
              {m.after.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </Card>
        </div>
      );
    case 'team':
      return (
        <div className='grid gap-3 sm:grid-cols-2'>
          {m.roles.map((r) => (
            <Card key={r.title}>
              <p className='font-semibold'>{r.title}</p>
              <p className='mt-1 text-sm'>{r.handles}</p>
              <p className='mt-2 text-xs text-neutral-600'>You decide: {r.ownerDecides}</p>
            </Card>
          ))}
        </div>
      );
  }
}

export function EstimateCard({ e }: { e: Estimate }) {
  return (
    <Card className='border-2'>
      <p className='text-xs font-semibold uppercase tracking-wide text-neutral-500'>
        {e.status === 'estimated' ? 'Estimate' : 'Dollar estimate'}
      </p>
      {e.status === 'estimated' && e.headline ? (
        <>
          <p className='mt-1 text-2xl font-semibold' style={{ color: 'var(--d-dark)' }}>
            {e.headline}
            <Chip tone='brand'>Estimate</Chip>
          </p>
          <p className='mt-2 text-sm text-neutral-700'>How it is worked out: {e.formula}</p>
          <table className='mt-3 w-full text-left text-sm'>
            <thead>
              <tr className='text-neutral-500'>
                <th className='py-1 font-medium'>Input</th>
                <th className='py-1 font-medium'>Value</th>
                <th className='py-1 font-medium'>Source</th>
              </tr>
            </thead>
            <tbody>
              {e.inputs.map((i) => (
                <tr key={i.label} className='border-t border-black/5 align-top'>
                  <td className='py-1.5 pr-2'>{i.label}</td>
                  <td className='py-1.5 pr-2'>
                    {i.display}
                    <Chip>{i.kind}</Chip>
                  </td>
                  <td className='py-1.5 text-neutral-600'>{i.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p className='mt-1 text-lg font-semibold'>{e.label}</p>
      )}
      {e.context ? <p className='mt-2 text-sm text-neutral-700'>{e.context}</p> : null}
      {e.assumptions.length > 0 ? (
        <ul className='mt-3 list-disc pl-5 text-sm text-neutral-700'>
          {e.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      ) : null}
      <p className='mt-3 text-sm font-semibold'>{ESTIMATE_DISCLAIMER}</p>
    </Card>
  );
}

function Logo({ v }: { v: CustomValues }) {
  const src = v.business.logo_data_uri;
  if (src)
    // A downloaded copy of the real logo file, kept in the demo itself.
    return (
      // eslint-disable-next-line @next/next/no-img-element -- data URI logo, nothing to optimize
      <img
        src={src}
        alt={`${v.business.name} logo`}
        className='max-h-12 w-auto max-w-[180px] object-contain'
      />
    );
  return (
    <span className='text-xl font-bold tracking-tight' style={{ color: 'var(--d-ink)' }}>
      {v.business.logo_fallback_text || v.business.name}
    </span>
  );
}

export function DemoView({ outputs, values }: { outputs: DemoOutputs; values: CustomValues }) {
  const primary = values.business.colors.primary;
  const style = {
    '--d-primary': primary,
    '--d-accent': values.business.colors.accent,
    '--d-dark': values.business.colors.dark,
    '--d-on-primary': readableOn(primary),
    '--d-ink': inkOnWhite(primary, values.business.colors.dark)
  } as CSSProperties;
  return (
    <main style={style} className='min-h-screen bg-[#faf9f7] text-[#1a1a1a]'>
      <div
        role='status'
        className='px-4 py-2 text-center text-sm font-semibold'
        style={{ background: 'var(--d-dark)', color: '#fff' }}
      >
        {DEMO_BANNER}
      </div>
      <header className='border-b border-black/10 bg-white'>
        <div className='mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-4'>
          <Logo v={values} />
          <p className='text-right text-xs font-medium text-neutral-500'>{BRAND_LINE}</p>
        </div>
        <div className='h-1' style={{ background: 'var(--d-primary)' }} />
      </header>
      <div className='mx-auto max-w-3xl px-4 pb-16'>
        <Section title='What we noticed'>
          <Card>
            <p>{outputs.proof.statement}</p>
            {outputs.proof.facts.length > 0 ? (
              <ul className='mt-2 list-disc pl-5 text-sm text-neutral-700'>
                {outputs.proof.facts.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            ) : null}
            {outputs.proof.items.length > 0 ? (
              <ul className='mt-3 space-y-1 text-sm'>
                {outputs.proof.items.map((i) => (
                  <li key={i.url}>
                    <a className='underline' href={i.url} rel='noreferrer noopener'>
                      Source
                    </a>{' '}
                    <span className='text-neutral-500'>
                      ({i.text}, checked {i.date})
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        </Section>
        <Section title={outputs.moduleTitle}>
          <ModuleView m={outputs.module} v={values} />
        </Section>
        <Section title='What it could mean'>
          <EstimateCard e={outputs.estimate} />
        </Section>
        <Section title='Next step'>
          <Card className='text-center'>
            <p className='mb-4'>
              This is a small sample of what we would build for {values.business.name}. Want to see
              your own?
            </p>
            <a
              href={values.cta_url}
              rel='noreferrer noopener'
              className='inline-block rounded-lg px-6 py-3 text-base font-semibold'
              style={{ background: 'var(--d-primary)', color: 'var(--d-on-primary)' }}
            >
              {CTA_LABEL}
            </a>
          </Card>
        </Section>
        <p className='mt-10 text-center text-xs text-neutral-500'>{BRAND_LINE}</p>
      </div>
    </main>
  );
}

export function EndedView() {
  return (
    <main className='flex min-h-screen items-center justify-center bg-[#faf9f7] px-4 text-center'>
      <div>
        <h1 className='text-2xl font-semibold'>This demo has ended</h1>
        <p className='mt-2 text-neutral-600'>{BRAND_LINE}</p>
      </div>
    </main>
  );
}
