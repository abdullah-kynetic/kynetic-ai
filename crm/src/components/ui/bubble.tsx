// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import * as React from 'react';

import { cn } from '@/lib/utils';

/** One chat message: incoming on the left, the business's own on the right. */
function Bubble({
  align = 'start',
  className,
  ...props
}: React.ComponentProps<'div'> & { align?: 'start' | 'end' }) {
  return (
    <div
      data-slot='bubble'
      data-align={align}
      className={cn(
        'flex w-fit max-w-[85%] min-w-0 flex-col gap-1 data-[align=end]:items-end data-[align=end]:self-end',
        className
      )}
      {...props}
    />
  );
}

/** The filled part of a bubble. `out` is the primary fill, `in` the quiet one. */
function BubbleContent({
  tone,
  className,
  ...props
}: React.ComponentProps<'div'> & { tone: 'in' | 'out' }) {
  return (
    <div
      data-slot='bubble-content'
      className={cn(
        'w-fit max-w-full min-w-0 rounded-xl px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap',
        tone === 'out' ? 'bg-primary text-primary-foreground' : 'border-border bg-muted border',
        className
      )}
      {...props}
    />
  );
}

export { Bubble, BubbleContent };
