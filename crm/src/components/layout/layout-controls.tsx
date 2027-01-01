// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { useSidebar } from '@/components/ui/sidebar';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ContentWidth } from '@/lib/layout-preferences';
import { useContentWidth } from './layout-preferences-provider';

function Choice<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className='space-y-1.5'>
      <p aria-hidden className='text-xs font-medium'>
        {label}
      </p>
      <ToggleGroup
        aria-label={label}
        variant='outline'
        spacing={0}
        className='w-full'
        value={[value]}
        // Pressing the selected item again would clear it; one of the two always stays chosen.
        onValueChange={([next]) => next && onChange(next as T)}
      >
        {options.map(([option, text]) => (
          <ToggleGroupItem
            key={option}
            value={option}
            className='aria-pressed:bg-primary aria-pressed:text-primary-foreground h-11 flex-1'
          >
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** Staff only (D3). Both are desktop choices, so the button is hidden on phones. */
export function LayoutControls() {
  const { open, setOpen } = useSidebar();
  const { contentWidth, setContentWidth } = useContentWidth();
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant='secondary' size='icon' className='hidden md:inline-flex' />}
        aria-label='Layout settings'
      >
        <Icons.adjustments aria-hidden />
      </PopoverTrigger>
      <PopoverContent align='end' className='w-64 gap-4'>
        <PopoverTitle>Layout</PopoverTitle>
        <Choice
          label='Sidebar'
          value={open ? 'expanded' : 'collapsed'}
          options={[
            ['expanded', 'Expanded'],
            ['collapsed', 'Collapsed']
          ]}
          onChange={(next) => setOpen(next === 'expanded')}
        />
        <Choice<ContentWidth>
          label='Content width'
          value={contentWidth}
          options={[
            ['centered', 'Centered'],
            ['full', 'Full width']
          ]}
          onChange={setContentWidth}
        />
      </PopoverContent>
    </Popover>
  );
}
