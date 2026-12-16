// SPEC-6-07 section 5. The web app manifest. Kynetic brand in v1 (Q-19); tenant branding comes later.
export const PWA_THEME_COLOR = '#faf8f5';
export const PWA_BACKGROUND_COLOR = '#faf8f5';

export type WebManifest = {
  name: string;
  short_name: string;
  description: string;
  id: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  orientation: 'portrait';
  theme_color: string;
  background_color: string;
  icons: { src: string; sizes: string; type: string; purpose?: string }[];
  shortcuts: { name: string; url: string }[];
};

export function buildManifest(): WebManifest {
  return {
    name: 'Kynetic Portal',
    short_name: 'Kynetic',
    description: 'Kynetic AI client portal and field mode',
    id: '/',
    start_url: '/dashboard?source=pwa',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    theme_color: PWA_THEME_COLOR,
    background_color: PWA_BACKGROUND_COLOR,
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/pwa/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable'
      }
    ],
    shortcuts: [{ name: "Today's visits", url: '/field?source=pwa' }]
  };
}
