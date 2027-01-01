// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { cn } from '@/lib/utils';

/** Up to two letters of a name. A phone number has none, so it gets a hash mark. */
export function initialsOf(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((w) => [...w][0] ?? '')
    .filter((c) => /\p{L}/u.test(c));
  return (letters.length ? letters.slice(0, 2).join('') : '#').toUpperCase();
}

/** Decorative: the name is always written beside it. */
export function Initials({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden='true'
      className={cn(
        'bg-muted text-foreground flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium',
        className
      )}
    >
      {initialsOf(name)}
    </span>
  );
}
