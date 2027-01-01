import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, layoutPreferences } from '@/lib/layout-preferences';

const cookies = (values: Record<string, string>) => (name: string) => values[name];

describe('layout preferences (D3)', () => {
  it('defaults to an open sidebar and centered content', () => {
    expect(layoutPreferences(cookies({}), true)).toEqual(DEFAULT_LAYOUT);
    expect(DEFAULT_LAYOUT).toEqual({ sidebarOpen: true, contentWidth: 'centered' });
  });

  it('reads the staff choices from the cookies', () => {
    const read = cookies({ sidebar_state: 'false', content_width: 'full' });
    expect(layoutPreferences(read, true)).toEqual({ sidebarOpen: false, contentWidth: 'full' });
  });

  it('ignores a value it does not know', () => {
    const read = cookies({ sidebar_state: 'nope', content_width: 'huge' });
    expect(layoutPreferences(read, true)).toEqual(DEFAULT_LAYOUT);
  });

  it('gives a client the default layout even with staff cookies in the browser', () => {
    const read = cookies({ sidebar_state: 'false', content_width: 'full' });
    expect(layoutPreferences(read, false)).toEqual(DEFAULT_LAYOUT);
  });
});
