// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { createContext, useCallback, useContext, useState, type CSSProperties } from 'react';
import {
  CONTENT_WIDTH_COOKIE,
  LAYOUT_COOKIE_MAX_AGE,
  type ContentWidth
} from '@/lib/layout-preferences';

type ContentWidthContextValue = {
  contentWidth: ContentWidth;
  setContentWidth: (width: ContentWidth) => void;
};

const ContentWidthContext = createContext<ContentWidthContextValue>({
  contentWidth: 'centered',
  setContentWidth: () => {}
});

export function useContentWidth() {
  return useContext(ContentWidthContext);
}

/**
 * Holds the content width. Page frames cap themselves with `max-w-(--content-max,80rem)`, so full
 * width is one custom property on a wrapper that takes no space of its own.
 */
export function LayoutPreferencesProvider({
  initialContentWidth,
  children
}: {
  initialContentWidth: ContentWidth;
  children: React.ReactNode;
}) {
  const [contentWidth, setWidth] = useState(initialContentWidth);
  const setContentWidth = useCallback((width: ContentWidth) => {
    setWidth(width);
    document.cookie = `${CONTENT_WIDTH_COOKIE}=${width}; path=/; max-age=${LAYOUT_COOKIE_MAX_AGE}; SameSite=Lax`;
  }, []);
  return (
    <ContentWidthContext.Provider value={{ contentWidth, setContentWidth }}>
      <div
        className='contents'
        data-content-width={contentWidth}
        style={contentWidth === 'full' ? ({ '--content-max': 'none' } as CSSProperties) : undefined}
      >
        {children}
      </div>
    </ContentWidthContext.Provider>
  );
}
