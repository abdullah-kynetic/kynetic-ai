'use client';

import type { ComponentProps } from 'react';
import { TablePlaceholder } from '@/features/pipeline/board/table-placeholder';
import { useClientModule } from '@/features/pipeline/board/use-client-module';
import type { AgencyTable } from './agency-table';

const load = () => import('./agency-table');

export function AgencyTableView(props: ComponentProps<typeof AgencyTable>) {
  const table = useClientModule(load);
  return table ? <table.AgencyTable {...props} /> : <TablePlaceholder />;
}
