import Link from 'next/link';
import type { ScanCard } from '@/server/problem-scan/card';
import { demoPrefill } from '@/server/problem-scan/card';
import { NO_PROVABLE } from '@/server/problem-scan/catalog';

// The problem card shown on the prospect record. Evidence links, a dollar estimate with its source, and the
// exact estimate line. Handoff button pre-fills the Demo Generator form (only when DEMO_GENERATOR is on).

function Evidence({ items }: { items: { url: string; date: string; note: string }[] }) {
  if (!items.length) return <p className='text-sm text-neutral-600'>No evidence link stored.</p>;
  return (
    <ul className='list-disc space-y-1 pl-5 text-sm'>
      {items.map((e) => (
        <li key={`${e.url}-${e.note}`}>
          <a className='break-all underline' href={e.url} target='_blank' rel='noreferrer noopener'>
            {e.url}
          </a>{' '}
          <span className='text-neutral-600'>
            ({e.date}) {e.note}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ProblemCardView({
  card,
  demoGeneratorOn
}: {
  card: ScanCard;
  demoGeneratorOn: boolean;
}) {
  const handoff = demoPrefill(card);
  const est = card.estimate;
  return (
    <section aria-label='Problem card' className='space-y-5 rounded-md border border-black/20 p-5'>
      <div>
        <p className='text-xs uppercase tracking-wide text-neutral-500'>Problem card</p>
        <h2 className='text-xl font-semibold'>{card.name}</h2>
        <p className='text-sm text-neutral-600'>
          {card.website || 'no website'} · {card.metro}
          {card.rank ? ` · rank ${card.rank} (batch ${card.batch})` : ' · not ranked'}
        </p>
      </div>
      {card.primary ? (
        <div className='space-y-2'>
          <h3 className='font-semibold'>
            Primary problem: {card.primary.id}, {card.primary.name}
          </h3>
          <p className='text-sm'>
            {card.primary.strength} evidence, severity {card.primary.severity} of 3. Fix:{' '}
            {card.primary.systemName}.
          </p>
          <p className='text-sm'>{card.primary.reason}</p>
          <Evidence items={card.primary.evidence} />
        </div>
      ) : (
        <p className='rounded-md bg-neutral-50 p-3 text-sm'>
          <strong>{NO_PROVABLE}.</strong> No Strong or Medium finding was seen, so this business
          stays out of the demo batches. A Weak finding alone is never the primary problem.
          {card.unknownProblems.length
            ? ` Still unknown: ${card.unknownProblems.join(', ')} (a free manual public check can fill them).`
            : ''}
        </p>
      )}
      {card.second ? (
        <p className='text-sm'>
          Second problem: {card.second.id}, {card.second.name} ({card.second.strength}).{' '}
          {card.secondInLoom
            ? 'May be mentioned in the Loom.'
            : 'Weak: never mentioned in the Loom.'}
        </p>
      ) : null}
      {card.checks?.length ? (
        <div className='space-y-3'>
          <h3 className='font-semibold'>Free site checks</h3>
          {card.checks.map((c) => (
            <div key={c.key} className='space-y-1 rounded-md border border-black/10 p-3'>
              <p className='text-sm font-medium'>
                {c.title}
                {c.status === 'ok' ? '' : ` (${c.status})`}
              </p>
              <ul className='list-disc pl-5 text-sm'>
                {c.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
              {c.evidence.length ? <Evidence items={c.evidence} /> : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className='space-y-1'>
        <h3 className='font-semibold'>Dollar estimate</h3>
        {est ? (
          <>
            <p className='text-sm'>{est.headline ? `${est.label}: ${est.headline}` : est.label}</p>
            {est.formula ? <p className='text-xs text-neutral-600'>How: {est.formula}</p> : null}
            {est.inputs.length ? (
              <ul className='list-disc pl-5 text-xs text-neutral-600'>
                {est.inputs.map((i) => (
                  <li key={i.label}>
                    {i.label}: {i.display} ({i.kind}; source: {i.source})
                  </li>
                ))}
              </ul>
            ) : null}
            {est.context ? <p className='text-xs text-neutral-600'>{est.context}</p> : null}
          </>
        ) : (
          <p className='text-sm'>Dollar estimate: not confirmed</p>
        )}
        <p className='text-xs font-medium'>{card.estimateLine}</p>
      </div>
      <div className='flex flex-wrap items-center gap-3 text-sm'>
        {handoff && demoGeneratorOn ? (
          <Link
            className='rounded-md bg-black px-4 py-2 font-semibold text-white'
            href={handoff.href}
          >
            Open in the demo generator ({handoff.systemName})
          </Link>
        ) : handoff ? (
          <span className='text-neutral-600'>
            Demo generator is off. Its form would be pre-filled with the {handoff.systemName}{' '}
            system.
          </span>
        ) : (
          <span className='text-neutral-600'>No demo hand-off: nothing provable yet.</span>
        )}
      </div>
    </section>
  );
}
