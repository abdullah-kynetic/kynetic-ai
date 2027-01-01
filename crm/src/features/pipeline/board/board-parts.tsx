// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { IconCalendar } from '@tabler/icons-react';
import * as React from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge, type StatusTone } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Column and card parts of Studio Admin's kanban, used by the client board and the agency board.

export const boardColumnClass = 'bg-muted/50 gap-3 rounded-xl border p-2.5';
export const boardCardClass = 'bg-card flex flex-col gap-3 rounded-xl border p-3 shadow-xs';

const TONE_DOT: Record<StatusTone, string> = {
  success: 'bg-success',
  info: 'bg-info',
  neutral: 'bg-muted-foreground',
  warning: 'bg-warning',
  error: 'bg-destructive'
};

export function ToneDot({ tone }: { tone: StatusTone }) {
  return (
    <span aria-hidden='true' className={cn('size-2.5 shrink-0 rounded-full', TONE_DOT[tone])} />
  );
}

export function ColumnHeader({
  name,
  count,
  detail,
  tone,
  action
}: {
  name: string;
  count: number;
  /** A second line, such as the column's total. */
  detail?: string;
  tone?: StatusTone;
  action?: React.ReactNode;
}) {
  return (
    <div className='flex items-start justify-between gap-2 px-1'>
      <div className='min-w-0'>
        <div className='flex items-center gap-2'>
          {tone ? <ToneDot tone={tone} /> : null}
          <h2 className='truncate text-sm font-medium'>{name}</h2>
          <Badge variant='outline' className='tabular-nums'>
            {count}
          </Badge>
        </div>
        {detail ? (
          <p className='text-muted-foreground mt-0.5 text-sm tabular-nums'>{detail}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}

export function Owner({ name }: { name: string }) {
  return (
    <span className='flex min-w-0 items-center gap-1.5'>
      <Avatar size='sm' aria-hidden='true'>
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <span className='truncate'>
        <span className='sr-only'>Owner: </span>
        {name}
      </span>
    </span>
  );
}

const DAY = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

/** A deal's expected close date (a plain `YYYY-MM-DD`). */
export const closeDay = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`));

export function DueDate({ iso }: { iso: string }) {
  return (
    <span className='ms-auto flex shrink-0 items-center gap-1 tabular-nums'>
      <IconCalendar className='size-3.5' aria-hidden='true' />
      <span className='sr-only'>Expected close </span>
      {closeDay(iso)}
    </span>
  );
}
