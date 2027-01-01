'use client';

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';

const TABS = ['people', 'roles'] as const;

/**
 * People first, the read only roles table second. Two buttons rather than the shared Tabs: its
 * re-render of the whole panel after hydration cost about 100 ms of blocking time on the users list
 * with a phone profile.
 */
export function PeopleTabs({
  label,
  people,
  roles
}: {
  label: string;
  people: ReactNode;
  roles: ReactNode;
}) {
  const [active, setActive] = useState<(typeof TABS)[number]>('people');
  const id = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next =
      e.key === 'Home' ? 'people' : e.key === 'End' || active === 'people' ? 'roles' : 'people';
    setActive(next);
    document.getElementById(`${id}-${next}-tab`)?.focus();
  };

  return (
    <div className='space-y-4'>
      <div
        role='tablist'
        aria-label={`${label} and roles`}
        className='bg-muted flex w-fit gap-1 rounded-lg p-1'
      >
        {TABS.map((tab) => (
          <button
            key={tab}
            type='button'
            role='tab'
            id={`${id}-${tab}-tab`}
            aria-selected={active === tab}
            aria-controls={active === tab ? `${id}-panel` : undefined}
            tabIndex={active === tab ? 0 : -1}
            className='text-muted-foreground aria-selected:bg-background aria-selected:text-foreground focus-visible:ring-ring min-h-11 rounded-md px-4 text-sm font-medium outline-none focus-visible:ring-2 aria-selected:shadow-sm'
            onClick={() => setActive(tab)}
            onKeyDown={onKeyDown}
          >
            {tab === 'people' ? label : 'Roles'}
          </button>
        ))}
      </div>
      <div role='tabpanel' id={`${id}-panel`} aria-labelledby={`${id}-${active}-tab`}>
        {active === 'people' ? people : roles}
      </div>
    </div>
  );
}
