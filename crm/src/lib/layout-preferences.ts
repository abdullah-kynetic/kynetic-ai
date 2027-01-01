// The staff layout choices (sidebar collapsed, content width), kept in cookies and read on the server
// so the first paint is already right. Clients have no layout controls (decision D3). Pure.

export const SIDEBAR_COOKIE = 'sidebar_state';
export const CONTENT_WIDTH_COOKIE = 'content_width';
export const LAYOUT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type ContentWidth = 'centered' | 'full';
export type LayoutPreferences = { sidebarOpen: boolean; contentWidth: ContentWidth };

export const DEFAULT_LAYOUT: LayoutPreferences = { sidebarOpen: true, contentWidth: 'centered' };

/** What to render with. Anyone without layout controls gets the default, whatever a cookie says. */
export function layoutPreferences(
  cookie: (name: string) => string | undefined,
  canChange: boolean
): LayoutPreferences {
  if (!canChange) return DEFAULT_LAYOUT;
  return {
    sidebarOpen: cookie(SIDEBAR_COOKIE) !== 'false',
    contentWidth: cookie(CONTENT_WIDTH_COOKIE) === 'full' ? 'full' : 'centered'
  };
}
