'use client';

import { useRouter } from 'next/navigation';
import type { ComponentProps } from 'react';
import { TableRow } from '@/components/ui/table';

/** A table row that opens its record on click. Keyboard users use the name link inside the row. */
export function ClickableRow({
  href,
  onClick,
  className,
  ...props
}: { href: string } & ComponentProps<typeof TableRow>) {
  const router = useRouter();
  return (
    <TableRow
      {...props}
      className={`cursor-pointer ${className ?? ''}`}
      onClick={(event) => {
        onClick?.(event);
        const target = event.target as HTMLElement;
        if (target.closest('a,button,input,select,textarea,label,form,summary')) return;
        router.push(href);
      }}
    />
  );
}
