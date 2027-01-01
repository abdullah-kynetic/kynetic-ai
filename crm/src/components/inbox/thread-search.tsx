// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { useState, type ReactNode } from 'react';
import { Input } from '@/components/ui/input';

/**
 * Narrows the conversations already on screen by name or text. It asks the server for nothing, so
 * the hint says older pages are not searched.
 */
export function ThreadSearch({
  items,
  more,
  footer
}: {
  items: { key: string; text: string; node: ReactNode }[];
  /** There are older conversations than the ones on screen. */
  more: boolean;
  footer?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.text.toLowerCase().includes(q)) : items;
  return (
    <>
      <div className='border-b p-2'>
        <Input
          type='search'
          aria-label='Search shown conversations'
          placeholder='Search these conversations'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <ul aria-label='Conversations' className='divide-y'>
          {shown.map((i) => (
            <li key={i.key}>{i.node}</li>
          ))}
        </ul>
        {q && shown.length === 0 && (
          <p role='status' className='text-muted-foreground p-4 text-sm'>
            No match here.{more ? ' Older conversations are not searched.' : ''}
          </p>
        )}
        {footer}
      </div>
    </>
  );
}
