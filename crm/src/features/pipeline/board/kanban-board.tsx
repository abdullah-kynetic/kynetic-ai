// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { IconChevronDown, IconChevronRight, IconGripVertical } from '@tabler/icons-react';
import Link from 'next/link';
import * as React from 'react';

import { HydrationBoundary } from '@/components/perf/hydration-boundary';
import { StatusBadge, Badge, type StatusTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay
} from '@/components/ui/kanban';
import { cn } from '@/lib/utils';
import { formatCents } from '@/server/deals/money';
import type { BoardDeal } from '@/server/deals/pipelines';
import { boardCardClass, boardColumnClass, ColumnHeader, DueDate, Owner } from './board-parts';
import {
  columnStats,
  dropSpot,
  COLUMN_PAGE,
  mergeWindow,
  sameSpot,
  spotOf,
  windowColumns,
  type Columns,
  type Limits
} from './board-state';
import { MoveMenu } from './move-menu';
import { useDealMoves, type BoardData, type Stage } from './use-deal-moves';

export type { BoardData };

const stageTone = (s: Stage): StatusTone => (s.isWon ? 'success' : s.isLost ? 'neutral' : 'info');

/** The kanban board (F-16). Moves are persisted by `useDealMoves`, shared with the table view. */
export function KanbanBoardView({ data, canWrite }: { data: BoardData; canWrite: boolean }) {
  const { cols, colsRef, apply, commit, requestMove, dealById, moveUi } = useDealMoves(data);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  // How many cards each column shows, and the moved cards shown from further down.
  const [limits, setLimits] = React.useState<Limits>({});
  const [pinned, setPinned] = React.useState<Set<string>>(new Set());
  const [shownFor, setShownFor] = React.useState(data);
  if (shownFor !== data) {
    setShownFor(data);
    setLimits({});
    setPinned(new Set());
  }
  const windowRef = React.useRef({ limits, pinned });
  React.useEffect(() => {
    windowRef.current = { limits, pinned };
  });
  const visible = React.useMemo(() => windowColumns(cols, limits, pinned), [cols, limits, pinned]);
  const dragStart = React.useRef<{ cols: Columns; limits: Limits } | null>(null);

  const ownerName = React.useMemo(
    () => new Map(data.owners.map((o) => [o.id, o.name])),
    [data.owners]
  );
  const overdue = React.useMemo(() => new Set(data.overdueDealIds), [data.overdueDealIds]);

  const setWindow = (next: Limits) => {
    windowRef.current = { ...windowRef.current, limits: next };
    setLimits(next);
  };

  /** The kanban reports its new visible order; the hidden cards are put back under it. */
  const onDragChange = (next: Columns) => {
    const now = windowRef.current;
    const merged = mergeWindow(colsRef.current, now.limits, now.pinned, next);
    setWindow(merged.limits);
    apply(merged.columns);
  };

  /** A column the drag took a card from fills back up to a full page. */
  const refill = () =>
    setWindow(
      Object.fromEntries(
        Object.entries(windowRef.current.limits).map(([id, n]) => [id, Math.max(n, COLUMN_PAGE)])
      )
    );

  const finishDrag = (activeId: string, hadTarget: boolean) => {
    const snapshot = dragStart.current;
    dragStart.current = null;
    if (!snapshot) return;
    if (!hadTarget) {
      apply(snapshot.cols);
      setWindow(snapshot.limits);
      return;
    }
    // The kanban applies a same-column reorder after this callback, so read the result next tick.
    queueMicrotask(() => {
      const from = spotOf(snapshot.cols, activeId);
      const to = spotOf(colsRef.current, activeId);
      if (from && to && !sameSpot(from, to)) commit(activeId, from, to);
      refill();
    });
  };

  const moveFromMenu = (dealId: string, stageId: string) => {
    // The card lands at the bottom of the column, which may be past the cards shown.
    setPinned((prev) => new Set(prev).add(dealId));
    requestMove(dealId, { stageId });
  };

  const dropByKeyboard = (dealId: string, overId: string) => {
    const to = dropSpot(colsRef.current, dealId, overId);
    if (!to) return;
    setPinned((prev) => new Set(prev).add(dealId));
    requestMove(dealId, to);
  };

  const toggle = (stageId: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(stageId)) next.add(stageId);
      return next;
    });

  if (data.stages.length === 0) return null;

  const card = (deal: BoardDeal, writable: boolean) => (
    <DealCard
      deal={deal}
      stages={data.stages}
      contactName={data.contactNames[deal.id]}
      ownerName={deal.ownerId ? ownerName.get(deal.ownerId) : undefined}
      isOverdue={overdue.has(deal.id)}
      body={data.bodies?.[deal.id]}
      canWrite={writable}
      onMove={(stageId) => moveFromMenu(deal.id, stageId)}
    />
  );

  return (
    <>
      <Kanban
        value={visible}
        onValueChange={onDragChange}
        getItemValue={(d: BoardDeal) => d.id}
        onDragStart={() => {
          dragStart.current = { cols: colsRef.current, limits: windowRef.current.limits };
        }}
        onDragEnd={(e) => {
          // The kanban ignores keyboard drags (their key press is already handled), so place the
          // card here.
          if (e.activatorEvent instanceof KeyboardEvent && e.over) {
            dragStart.current = null;
            dropByKeyboard(String(e.active.id), String(e.over.id));
          } else finishDrag(String(e.active.id), e.over !== null);
        }}
        onDragCancel={(e) => finishDrag(String(e.active.id), false)}
      >
        <KanbanBoard
          className='relative min-h-0 flex-1 snap-x snap-mandatory items-start gap-3 overflow-x-auto pb-3'
          aria-label='Pipeline stages'
        >
          {data.stages.map((stage) => {
            const deals = cols[stage.id] ?? [];
            const shown = visible[stage.id] ?? [];
            const hidden = deals.length - shown.length;
            const { count, totalCents } = columnStats(deals);
            const isCollapsed = collapsed.has(stage.id);
            const collapsible = stage.isWon || stage.isLost;
            return (
              <HydrationBoundary key={stage.id}>
                <KanbanColumn
                  value={stage.id}
                  role='group'
                  aria-label={stage.name}
                  className={cn(
                    boardColumnClass,
                    'h-fit max-h-full w-72 shrink-0 snap-start',
                    isCollapsed && 'w-44'
                  )}
                >
                  <ColumnHeader
                    name={stage.name}
                    count={count}
                    detail={formatCents(totalCents)}
                    tone={stageTone(stage)}
                    action={
                      collapsible ? (
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon'
                          aria-expanded={!isCollapsed}
                          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${stage.name}`}
                          onClick={() => toggle(stage.id)}
                        >
                          {isCollapsed ? <IconChevronRight /> : <IconChevronDown />}
                        </Button>
                      ) : null
                    }
                  />
                  <div
                    className={cn('flex min-h-12 flex-col gap-2', isCollapsed && 'hidden')}
                    data-testid={`stage-${stage.name}`}
                  >
                    {shown.map((deal) => (
                      <KanbanItem
                        key={deal.id}
                        value={deal.id}
                        disabled={!canWrite}
                        // Read only (view as): the cards stay readable and their links still open.
                        className='pointer-events-auto opacity-100'
                      >
                        {card(deal, canWrite)}
                      </KanbanItem>
                    ))}
                    {deals.length === 0 ? (
                      <p className='text-muted-foreground rounded-lg border border-dashed p-3 text-center text-sm'>
                        No deals here
                      </p>
                    ) : null}
                    {hidden > 0 ? (
                      <Button
                        type='button'
                        variant='outline'
                        onClick={() =>
                          setWindow({
                            ...windowRef.current.limits,
                            [stage.id]: (limits[stage.id] ?? COLUMN_PAGE) + COLUMN_PAGE
                          })
                        }
                      >
                        Show {Math.min(hidden, COLUMN_PAGE)} more of {hidden}
                        <span className='sr-only'> in {stage.name}</span>
                      </Button>
                    ) : null}
                  </div>
                </KanbanColumn>
              </HydrationBoundary>
            );
          })}
        </KanbanBoard>
        <KanbanOverlay>
          {({ value }) => {
            const deal = dealById(String(value));
            return deal ? card(deal, false) : null;
          }}
        </KanbanOverlay>
      </Kanban>
      {moveUi}
    </>
  );
}

function DealCard({
  deal,
  stages,
  contactName,
  ownerName,
  isOverdue,
  body,
  canWrite,
  onMove
}: {
  body?: React.ReactNode;
  deal: BoardDeal;
  stages: Stage[];
  contactName?: string;
  ownerName?: string;
  isOverdue: boolean;
  canWrite: boolean;
  onMove: (stageId: string) => void;
}) {
  return (
    <article aria-label={deal.title} className={boardCardClass}>
      <div className='flex items-start justify-between gap-1'>
        <div className='min-w-0'>
          <h3 className='text-sm font-medium'>
            {/* The shop jobs board has its own card body and no deal page link. */}
            {body ? (
              <span className='block truncate'>{deal.title}</span>
            ) : (
              <Link
                href={`/dashboard/leads/pipeline/${deal.id}`}
                prefetch={false}
                className='focus-visible:ring-ring block truncate rounded-sm hover:underline focus-visible:ring-2 focus-visible:outline-none pointer-coarse:py-3'
              >
                {deal.title}
              </Link>
            )}
          </h3>
          {contactName ? (
            <p className='text-muted-foreground truncate text-sm'>{contactName}</p>
          ) : null}
        </div>
        {canWrite ? (
          <div className='-mt-1 -mr-1 flex shrink-0 items-center'>
            <KanbanItemHandle
              aria-label={`Drag ${deal.title}. Space to lift, arrow keys to move, Space to drop, Escape to cancel.`}
              className={cn(
                'text-muted-foreground hover:bg-accent hidden items-center justify-center rounded-md md:inline-flex',
                body ? 'size-11' : 'size-8'
              )}
            >
              <IconGripVertical className='size-4' aria-hidden='true' />
            </KanbanItemHandle>
            <MoveMenu
              label={`Move ${deal.title} to stage`}
              className={body ? 'size-11' : undefined}
              targets={stages.filter((s) => s.id !== deal.stageId)}
              onMove={onMove}
            />
          </div>
        ) : null}
      </div>
      {body ? (
        body
      ) : (
        <>
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='text-sm font-medium tabular-nums'>{formatCents(deal.valueCents)}</span>
            {deal.source ? <Badge variant='outline'>{deal.source}</Badge> : null}
            {isOverdue ? (
              <StatusBadge tone='error'>
                <span className='sr-only'>Has an </span>Overdue task
              </StatusBadge>
            ) : null}
          </div>
          {ownerName || deal.expectedClose ? (
            <div className='text-muted-foreground flex items-center justify-between gap-2 border-t pt-2 text-sm'>
              {ownerName ? <Owner name={ownerName} /> : null}
              {deal.expectedClose ? <DueDate iso={deal.expectedClose} /> : null}
            </div>
          ) : null}
        </>
      )}
    </article>
  );
}
