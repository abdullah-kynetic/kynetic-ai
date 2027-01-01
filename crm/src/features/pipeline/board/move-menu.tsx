'use client';

import { IconDots } from '@tabler/icons-react';
import * as React from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';

/**
 * "Move to stage" for a card or a row: the way to move with a keyboard or a thumb. The menu itself is
 * built on first use: a board with many cards would otherwise set up one menu per card on load (P2).
 */
export function MoveMenu({
  label,
  targets,
  onMove,
  className
}: {
  label: string;
  targets: readonly { id: string; name: string }[];
  onMove: (stageId: string) => void;
  className?: string;
}) {
  const [used, setUsed] = React.useState(false);
  if (!used) {
    return (
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className={className}
        aria-label={label}
        aria-haspopup='menu'
        aria-expanded={false}
        onClick={() => setUsed(true)}
      >
        <IconDots />
      </Button>
    );
  }
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger
        render={
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className={className}
            aria-label={label}
          />
        }
      >
        <IconDots />
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-auto'>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Move to stage</DropdownMenuLabel>
          {targets.map((t) => (
            <DropdownMenuItem key={t.id} onClick={() => onMove(t.id)}>
              {t.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
