import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { EmptyState } from '@/components/ui/states';
import { KanbanBoardView } from '@/features/pipeline/board/kanban-board';
import { BoardFilterBar } from '@/features/pipeline/board/board-filters';
import { DealTableView } from '@/features/pipeline/board/deal-table-view';
import {
  readBoardFilters,
  readBoardView,
  type RawSearchParams
} from '@/features/pipeline/board/search-params';
import { ViewSwitch } from '@/features/pipeline/board/view-switch';
import { getBoardView, dealsScope } from '@/server/deals';
import { headers } from 'next/headers';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pipeline' };

// Kanban board (M2-02, PRD F-16). Base portal: platform, not behind the crm module (PRD decision 1).
export default async function PipelinePage({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const requestHeaders = await headers();
  const ctx = await dealsScope(requestHeaders);
  if (!ctx) {
    return (
      <PageContainer pageTitle='Pipeline' access={false}>
        {null}
      </PageContainer>
    );
  }
  const raw = await searchParams;
  const filters = readBoardFilters(raw);
  const shownAs = readBoardView(raw);
  const [view, writeCtx] = await Promise.all([
    getBoardView(ctx, filters),
    dealsScope(requestHeaders, 'write')
  ]);
  const stages = view.columns.map((c) => c.stage);
  const canWrite = writeCtx !== null;
  const data = {
    stages,
    deals: Object.fromEntries(view.columns.map((c) => [c.stage.id, c.deals])),
    contactNames: view.contactNames,
    overdueDealIds: view.overdueDealIds,
    owners: view.filters.owners
  };
  return (
    <PageContainer
      pageTitle='Pipeline'
      pageDescription={
        shownAs === 'table'
          ? 'Every deal in one list. Sort a column or move a deal from its menu.'
          : 'Drag a deal to move it between stages. Totals update as you go.'
      }
    >
      <div className='flex min-w-0 flex-1 flex-col gap-3'>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <BoardFilterBar
            owners={view.filters.owners}
            sources={view.filters.sources}
            ownerId={filters.ownerId}
            source={filters.source}
          />
          <ViewSwitch />
        </div>
        {stages.length === 0 ? (
          <EmptyState
            title='No pipeline yet'
            description='Your pipeline is set up when your account is created. Contact Kynetic if it is missing.'
          />
        ) : shownAs === 'table' ? (
          <DealTableView canWrite={canWrite} data={data} />
        ) : (
          <KanbanBoardView canWrite={canWrite} data={data} />
        )}
      </div>
    </PageContainer>
  );
}
