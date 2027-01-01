'use client';

import { navGroups as clientNavGroups } from '@/config/nav-config';
import type { NavGroup } from '@/types';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentType
} from 'react';
import type PaletteComponent from './palette';

type PaletteProps = React.ComponentProps<typeof PaletteComponent>;

const OpenSearchContext = createContext<() => void>(() => {});

/** Opens the command palette, loading it first if it has not arrived yet. */
export function useOpenSearch() {
  return useContext(OpenSearchContext);
}

/**
 * The palette is not needed to show a page, so its code loads once the browser is idle, or at once
 * when someone asks for it. The page is rendered beside it, never inside it, so it does not remount.
 */
export default function KBar({
  children,
  groups = clientNavGroups,
  role
}: {
  children: React.ReactNode;
  groups?: NavGroup[];
  role?: string;
}) {
  const [Palette, setPalette] = useState<ComponentType<PaletteProps> | null>(null);
  const toggle = useRef<(() => void) | null>(null);
  const openRequested = useRef(false);

  const load = useCallback(() => {
    void import('./palette').then((module) => setPalette(() => module.default));
  }, []);

  const open = useCallback(() => {
    if (toggle.current) return toggle.current();
    openRequested.current = true;
    load();
  }, [load]);

  const onReady = useCallback((paletteToggle: () => void) => {
    toggle.current = paletteToggle;
    if (!openRequested.current) return;
    openRequested.current = false;
    paletteToggle();
  }, []);

  useEffect(() => {
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = window.setTimeout(load, 2000);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(load, { timeout: 4000 });
    return () => window.cancelIdleCallback(idle);
  }, [load]);

  // Until the palette is here to listen for itself, Cmd+K and Ctrl+K are caught by the shell.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (toggle.current || event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey))
        return;
      event.preventDefault();
      open();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <OpenSearchContext.Provider value={open}>
      {children}
      {Palette && <Palette groups={groups} role={role} onReady={onReady} />}
    </OpenSearchContext.Provider>
  );
}
