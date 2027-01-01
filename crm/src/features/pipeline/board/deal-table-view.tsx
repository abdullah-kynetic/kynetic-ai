'use client';

import type { ComponentProps } from 'react';
import type { DealTable } from './deal-table';
import { TablePlaceholder } from './table-placeholder';
import { useClientModule } from './use-client-module';

const load = () => import('./deal-table');

export function DealTableView(props: ComponentProps<typeof DealTable>) {
  const table = useClientModule(load);
  return table ? <table.DealTable {...props} /> : <TablePlaceholder />;
}
