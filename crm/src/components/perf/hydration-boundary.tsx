import { Suspense, type ReactNode } from 'react';

/**
 * A Suspense boundary that nothing suspends in. React hydrates each one on its own and can pause
 * between them, so a page does not hydrate in one long block that ignores taps.
 */
export function HydrationBoundary({ children }: { children: ReactNode }) {
  return <Suspense>{children}</Suspense>;
}
