// Table or cards on the two people screens, kept in a cookie so the server paints the right one first.
// Pure.
export const PEOPLE_VIEW_COOKIE = 'people_view';

export type PeopleView = 'table' | 'grid';

/** A saved choice wins. Without one a phone starts on cards, which need no sideways scroll. */
export function peopleView(saved: string | undefined, userAgent: string | null): PeopleView {
  if (saved === 'table' || saved === 'grid') return saved;
  return /\bMobi/.test(userAgent ?? '') ? 'grid' : 'table';
}

export const PAGE_SIZE = 20;

/** One page of a list, with the page number held inside what exists. */
export function pageOf<T>(items: readonly T[], page: number, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(Math.max(page, 0), pages - 1);
  return { items: items.slice(at * size, (at + 1) * size), page: at, pages };
}

/** Initials for the avatar: two words give two letters, an email gives its first. */
export function initials(name: string): string {
  const words = name
    .split('@')[0]!
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((w) => [...w][0]!);
  return letters.join('').toUpperCase() || '?';
}
