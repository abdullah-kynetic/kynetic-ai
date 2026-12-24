import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import {
  AUDIT_BOARD_NAME,
  AUDIT_GAPS,
  AUDIT_UNKNOWNS
} from '@/server/demo/sample-remodeling-content';
import { demoContext } from '../_lib/context';

/** D12: what anyone can see from the outside, mapped to the five systems. The business is only ever "Remodeler X". */
export default async function DemoAuditBoardPage() {
  await demoContext();
  return (
    <PageContainer
      pageTitle={`Public-info audit: ${AUDIT_BOARD_NAME}`}
      pageDescription='A small residential remodeler found online. Public pages only. Nobody was contacted.'
    >
      <ol className='grid gap-3' data-testid='audit-gaps'>
        {AUDIT_GAPS.map((g) => (
          <li
            key={g.id}
            className='bg-card grid gap-1 rounded-[var(--radius-card)] border p-4 sm:grid-cols-[3rem_1fr_14rem] sm:items-start sm:gap-4'
            data-testid={`audit-gap-${g.id}`}
          >
            <span className='text-muted-foreground text-sm font-medium'>{g.id}</span>
            <span className='text-sm'>{g.seen}</span>
            <span className='text-sm font-medium'>{g.system}</span>
          </li>
        ))}
      </ol>
      <p className='text-muted-foreground mt-4 text-sm' data-testid='audit-unknowns'>
        {AUDIT_UNKNOWNS}
      </p>
    </PageContainer>
  );
}
