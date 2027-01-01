// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { useOpenSearch } from '@/components/kbar';
import { Icons } from '@/components/icons';

/** The top bar's way into the command palette (F-37). An icon on phones, a field on wider screens. */
export function SearchTrigger() {
  const openSearch = useOpenSearch();
  return (
    <button
      type='button'
      onClick={openSearch}
      aria-label='Jump to'
      className='text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring sm:border-input sm:bg-card flex size-11 shrink-0 items-center justify-center gap-2 rounded-lg text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none sm:w-auto sm:justify-start sm:border sm:px-3 lg:w-56'
    >
      <Icons.search aria-hidden className='size-4 shrink-0' />
      <span className='hidden sm:inline lg:flex-1 lg:text-left'>Jump to</span>
      <kbd
        aria-hidden
        className='bg-muted hidden rounded-[6px] border px-1.5 font-mono text-[11px] leading-5 sm:inline'
      >
        ⌘K
      </kbd>
    </button>
  );
}
