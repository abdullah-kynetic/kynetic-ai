// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import * as React from 'react';

import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { Badge } from '@/components/ui/badge';
import { MoveMenu } from '@/features/pipeline/board/move-menu';
import { useDataTable } from '@/hooks/use-data-table';
import type { DataTableFeatures } from '@/lib/data-table-features';
import { MoveError } from './pipeline-dnd';
import {
  moveTargets,
  usePipelineMove,
  type CardData,
  type PipelineColumnId
} from './pipeline-move';

export type AgencyRow = CardData & {
  name: string;
  email: string | null;
  stage: string;
  stageOrder: number;
  /** A client account's build page. */
  href?: string;
};

type Column = ColumnDef<DataTableFeatures, AgencyRow>;

const column = (
  id: string,
  label: string,
  get: (r: AgencyRow) => string | number,
  cell: Column['cell']
): Column => ({
  id,
  accessorFn: get,
  header: ({ column: c }) => <DataTableColumnHeader column={c} label={label} />,
  cell,
  meta: { label }
});

/** The agency board's records as a sortable, paged table, with the same moves. */
export function AgencyTable({ rows, canMove }: { rows: AgencyRow[]; canMove: boolean }) {
  const { move, error } = usePipelineMove();

  const columns = React.useMemo<Column[]>(() => {
    const list: Column[] = [
      column(
        'name',
        'Name',
        (r) => r.name,
        ({ row }) => (
          <div className='max-w-64 min-w-40'>
            {row.original.href ? (
              <Link
                href={row.original.href}
                prefetch={false}
                className='focus-visible:ring-ring block truncate rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none pointer-coarse:py-3'
              >
                {row.original.name}
              </Link>
            ) : (
              <span className='block truncate font-medium'>{row.original.name}</span>
            )}
          </div>
        )
      ),
      column(
        'stage',
        'Stage',
        (r) => r.stageOrder,
        ({ row }) => <Badge variant='outline'>{row.original.stage}</Badge>
      ),
      column(
        'kind',
        'Type',
        (r) => r.kind,
        ({ row }) => (row.original.kind === 'client' ? 'Client account' : 'Prospect')
      ),
      column(
        'email',
        'Email',
        (r) => r.email ?? '',
        ({ row }) => row.original.email ?? <span className='text-muted-foreground'>Not set</span>
      )
    ];
    if (canMove) {
      list.push({
        id: 'actions',
        header: () => <span className='sr-only'>Move</span>,
        cell: ({ row }) => (
          <MoveMenu
            label={`Move ${row.original.name} to stage`}
            targets={moveTargets(row.original)}
            onMove={(to) => void move(row.original, to as PipelineColumnId)}
          />
        ),
        enableSorting: false,
        enableHiding: false,
        size: 64
      });
    }
    return list;
  }, [canMove, move]);

  const { table } = useDataTable({
    data: rows,
    columns,
    mode: 'client',
    getRowId: (r) => `${r.kind}:${r.id}`,
    enableRowSelection: false,
    autoResetPageIndex: false,
    initialState: { pagination: { pageIndex: 0, pageSize: 20 } }
  });

  return (
    <div className='flex min-w-0 flex-col gap-3'>
      <MoveError message={error} />
      <p className='text-muted-foreground text-sm tabular-nums'>
        {rows.length} {rows.length === 1 ? 'record' : 'records'}
      </p>
      <DataTable
        table={table}
        aria-label='Sales pipeline'
        className='flex-none [&_.absolute.inset-0]:static [&_[data-slot=data-table-pagination]>div:first-child]:hidden max-md:[&_[data-slot=data-table-pagination]_button]:min-w-11'
      />
    </div>
  );
}
