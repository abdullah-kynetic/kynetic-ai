'use client';

import { useLayoutEffect } from 'react';

/**
 * Turns on the design-system look (docs/design/DESIGN-SYSTEM.md) for the area that mounts it.
 * Demo stage: only the clients area uses it. It sets data-look on <html> so the sidebar, the top
 * bar, menus and dialogs, which render outside the page tree, follow the same tokens.
 */
export function LookScope() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.look = 'ds';
    return () => {
      delete root.dataset.look;
    };
  }, []);
  return null;
}
