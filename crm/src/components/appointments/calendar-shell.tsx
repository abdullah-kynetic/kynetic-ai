'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { IconAdjustmentsHorizontal, IconChevronLeft, IconPlus } from '@tabler/icons-react';
import { cn } from '@/lib/utils';

/**
 * Side panel and calendar. Side by side from `xl`; below that they are one screen at a time, with a
 * back control (00-finished-product.md, phone state).
 */
export function CalendarShell({
  panel,
  children,
  canBook,
  initialPanel
}: {
  panel: ReactNode;
  children: ReactNode;
  canBook: boolean;
  initialPanel: boolean;
}) {
  const [open, setOpen] = useState(initialPanel);
  const wanted = useRef<'book' | 'back' | 'calendar' | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const filters = useRef<HTMLButtonElement>(null);

  // Focus follows the screen change, once the new screen is on the page.
  useEffect(() => {
    if (wanted.current === 'book') document.getElementById('appointment-contact')?.focus();
    if (wanted.current === 'back') back.current?.focus();
    if (wanted.current === 'calendar') filters.current?.focus();
    wanted.current = null;
  }, [open]);

  const show = (next: 'book' | 'back') => {
    wanted.current = next;
    setOpen(true);
  };

  return (
    <div className='grid items-start gap-4 xl:grid-cols-[20rem_minmax(0,1fr)]'>
      <div className={cn('min-w-0 gap-4 xl:grid', open ? 'grid' : 'hidden')}>
        <Button
          ref={back}
          type='button'
          variant='outline'
          className='justify-self-start xl:hidden'
          onClick={() => {
            wanted.current = 'calendar';
            setOpen(false);
          }}
        >
          <IconChevronLeft aria-hidden='true' />
          Back to calendar
        </Button>
        {panel}
      </div>
      <div className={cn('min-w-0 gap-3 xl:grid', open ? 'hidden' : 'grid')}>
        <div className='flex flex-wrap gap-2 xl:hidden'>
          {canBook ? (
            <Button type='button' onClick={() => show('book')}>
              <IconPlus aria-hidden='true' />
              Book appointment
            </Button>
          ) : null}
          <Button ref={filters} type='button' variant='outline' onClick={() => show('back')}>
            <IconAdjustmentsHorizontal aria-hidden='true' />
            Dates and filters
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}
