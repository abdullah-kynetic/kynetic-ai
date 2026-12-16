'use client';

import { useEffect } from 'react';

/** SPEC-1-07 keyboard: arrow keys move between conversations, Enter opens (links do that), `r` jumps to the reply box. */
export function ThreadKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'r') {
        const box = document.getElementById('reply-body');
        if (box) {
          e.preventDefault();
          box.focus();
        }
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const rows = [...document.querySelectorAll<HTMLElement>('a[data-thread-row]')];
      if (rows.length === 0) return;
      const i = rows.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'ArrowDown' ? Math.min(i + 1, rows.length - 1) : Math.max(i - 1, 0);
      e.preventDefault();
      rows[i === -1 ? 0 : next]?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return null;
}
