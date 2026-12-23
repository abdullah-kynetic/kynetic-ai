import Link from 'next/link';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { SYSTEMS_OVERVIEW } from '@/server/demo/sample-remodeling-content';
import { demoContext } from '../_lib/context';

/** D13: the five Phase 1 systems on one page. What each one does, and where to see it on sample data. */
export default async function DemoSystemsPage() {
  await demoContext();
  return (
    <PageContainer
      pageTitle='The five systems'
      pageDescription='What each Phase 1 system does, shown on sample data.'
    >
      <ul className='grid gap-3 sm:grid-cols-2' data-testid='systems-overview'>
        {SYSTEMS_OVERVIEW.map((s, i) => (
          <li
            key={s.key}
            className='bg-card grid gap-2 rounded-[var(--radius-card)] border p-4'
            data-testid={`system-${s.key}`}
          >
            <h2 className='text-base font-medium'>
              <span className='text-muted-foreground'>{i + 1}. </span>
              {s.name}
            </h2>
            <p className='text-sm'>{s.does}</p>
            <Link className='text-sm underline' href={s.href}>
              See it: {s.demo}
            </Link>
          </li>
        ))}
      </ul>
    </PageContainer>
  );
}
