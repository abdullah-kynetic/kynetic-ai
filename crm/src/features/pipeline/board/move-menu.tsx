'use client';

import { IconDots } from '@tabler/icons-react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';

/** "Move to stage" for a card or a row: the way to move with a keyboard or a thumb. */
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
  return (
    <DropdownMenu>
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
