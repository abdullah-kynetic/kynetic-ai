'use client';

import * as React from 'react';

/**
 * Loads a view's code only when it is shown, so the board does not carry the table's (P4). A plain
 * import after mount, not a lazy component: page content stays outside Suspense. `load` must be a
 * stable function. A failed load goes to the page's error screen.
 */
export function useClientModule<T>(load: () => Promise<T>): T | null {
  const [state, setState] = React.useState<{ module: T } | { error: unknown } | null>(null);
  React.useEffect(() => {
    let mounted = true;
    load().then(
      (module) => mounted && setState({ module }),
      (error: unknown) => mounted && setState({ error })
    );
    return () => {
      mounted = false;
    };
  }, [load]);
  if (state && 'error' in state) throw state.error;
  return state?.module ?? null;
}
