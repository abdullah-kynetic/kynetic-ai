// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { KBarResults, useMatches } from 'kbar';
import { useEffect, useRef } from 'react';
import ResultItem from './result-item';

export default function RenderResults() {
  const { results, rootActionId } = useMatches();
  const list = useRef<HTMLDivElement>(null);
  const hasResults = results.length > 0;

  // The list scrolls, so it must be reachable by keyboard; kbar renders its scroller itself.
  useEffect(() => {
    const scroller = list.current?.firstElementChild;
    if (scroller instanceof HTMLElement) scroller.tabIndex = 0;
  }, [hasResults]);

  if (!results.length) {
    return (
      <div className='text-muted-foreground flex h-full items-center justify-center px-4 text-center text-sm'>
        No results found.
      </div>
    );
  }

  return (
    <div ref={list}>
      <KBarResults
        maxHeight={320}
        items={results}
        onRender={({ item, active }) =>
          typeof item === 'string' ? (
            <div className='text-muted-foreground px-4.5 pt-3 pb-1 text-xs font-medium'>{item}</div>
          ) : (
            <ResultItem action={item} active={active} currentRootActionId={rootActionId ?? ''} />
          )
        }
      />
    </div>
  );
}
