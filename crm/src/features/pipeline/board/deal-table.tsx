// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import * as React from 'react';

import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { useDataTable } from '@/hooks/use-data-table';
import type { DataTableFeatures } from '@/lib/data-table-features';
import { formatCents } from '@/server/deals/money';
import type { BoardDeal } from '@/server/deals/pipelines';
import { closeDay, Owner, ToneDot } from './board-parts';
import { MoveMenu } from './move-menu';
import { useDealMoves, type BoardData, type Stage } from './use-deal-moves';

type Row = BoardDeal & {
  stage: Stage;
  stageOrder: number;
  contactName?: string;
  ownerName?: string;
  isOverdue: boolean;
};

type Column = ColumnDef<DataTableFeatures, Row>;

const text = (
  id: string,
  label: string,
  get: (r: Row) => string,
  cell: Column['cell']
): Column => ({
  id,
  accessorFn: get,
  header: ({ column }) => <DataTableColumnHeader column={column} label={label} />,
  cell,
  meta: { label }
});

const none = <span className='text-muted-foreground'>Not set</span>;

/** The same deals as the board, as a sortable, paged table (Studio Admin's opportunities table). */
export function DealTable({ data, canWrite }: { data: BoardData; canWrite: boolean }) {
  const { cols, requestMove, moveUi } = useDealMoves(data);

  const rows = React.useMemo(() => {
    const owners = new Map(data.owners.map((o) => [o.id, o.name]));
    const overdue = new Set(data.overdueDealIds);
    return data.stages.flatMap((stage, stageOrder) =>
      (cols[stage.id] ?? []).map((deal): Row => ({
        ...deal,
        stage,
        stageOrder,
        contactName: data.contactNames[deal.id],
        ownerName: deal.ownerId ? owners.get(deal.ownerId) : undefined,
        isOverdue: overdue.has(deal.id)
      }))
    );
  }, [cols, data]);

  const columns = React.useMemo<Column[]>(() => {
    const list: Column[] = [
      text(
        'title',
        'Deal',
        (r) => r.title,
        ({ row }) => (
          <div className='max-w-64 min-w-40'>
            <Link
              href={`/dashboard/leads/pipeline/${row.original.id}`}
              prefetch={false}
              className='focus-visible:ring-ring block truncate rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none pointer-coarse:py-3'
            >
              {row.original.title}
            </Link>
            {row.original.contactName ? (
              <span className='text-muted-foreground block truncate'>
                {row.original.contactName}
              </span>
            ) : null}
            {row.original.isOverdue ? (
              <StatusBadge tone='error'>
                <span className='sr-only'>Has an </span>Overdue task
              </StatusBadge>
            ) : null}
          </div>
        )
      ),
      {
        id: 'stage',
        accessorFn: (r) => r.stageOrder,
        header: ({ column }) => <DataTableColumnHeader column={column} label='Stage' />,
        cell: ({ row }) => (
          <Badge variant='outline' className='gap-1.5'>
            <ToneDot
              tone={
                row.original.stage.isWon
                  ? 'success'
                  : row.original.stage.isLost
                    ? 'neutral'
                    : 'info'
              }
            />
            {row.original.stage.name}
          </Badge>
        ),
        meta: { label: 'Stage' }
      },
      {
        id: 'value',
        accessorFn: (r) => r.valueCents,
        header: ({ column }) => <DataTableColumnHeader column={column} label='Value' />,
        cell: ({ row }) => (
          <span className='font-medium tabular-nums'>{formatCents(row.original.valueCents)}</span>
        ),
        meta: { label: 'Value' }
      },
      text(
        'owner',
        'Owner',
        (r) => r.ownerName ?? '',
        ({ row }) => (row.original.ownerName ? <Owner name={row.original.ownerName} /> : none)
      ),
      text(
        'close',
        'Expected close',
        (r) => r.expectedClose ?? '',
        ({ row }) =>
          row.original.expectedClose ? (
            <span className='whitespace-nowrap tabular-nums'>
              {closeDay(row.original.expectedClose)}
            </span>
          ) : (
            none
          )
      ),
      text(
        'leadSource',
        'Source',
        (r) => r.source ?? '',
        ({ row }) => row.original.source ?? none
      )
    ];
    if (canWrite) {
      list.push({
        id: 'actions',
        header: () => <span className='sr-only'>Move</span>,
        cell: ({ row }) => (
          <MoveMenu
            label={`Move ${row.original.title} to stage`}
            targets={data.stages.filter((s) => s.id !== row.original.stage.id)}
            onMove={(stageId) => requestMove(row.original.id, { stageId })}
          />
        ),
        enableSorting: false,
        enableHiding: false,
        size: 64
      });
    }
    return list;
  }, [canWrite, data.stages, requestMove]);

  const { table } = useDataTable({
    data: rows,
    columns,
    mode: 'client',
    getRowId: (r) => r.id,
    enableRowSelection: false,
    autoResetPageIndex: false,
    initialState: { pagination: { pageIndex: 0, pageSize: 20 } }
  });

  return (
    <>
      <p className='text-muted-foreground text-sm tabular-nums'>
        {rows.length} {rows.length === 1 ? 'deal' : 'deals'}
      </p>
      {/* The table takes its own height here: the page scrolls, and wide rows scroll in the frame.
          The shared "rows selected" line is hidden, because nothing here is selectable. */}
      <DataTable
        table={table}
        aria-label='Deals'
        className='flex-none [&_.absolute.inset-0]:static [&_[data-slot=data-table-pagination]>div:first-child]:hidden max-md:[&_[data-slot=data-table-pagination]_button]:min-w-11'
      />
      {moveUi}
    </>
  );
}
