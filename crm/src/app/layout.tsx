import Providers from '@/components/layout/providers';
import { getEnv } from '@/server/env';
import { Toaster } from '@/components/ui/sonner';
import { fontVariables } from '@/components/themes/font.config';
import { THEME } from '@/components/themes/theme.config';
import ThemeProvider from '@/components/themes/theme-provider';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import NextTopLoader from 'nextjs-toploader';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import '../styles/globals.css';

export const metadata: Metadata = {
  ...(process.env.NEXT_PUBLIC_APP_URL
    ? { metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL) }
    : {}),
  title: {
    default: 'Kynetic',
    template: '%s | Kynetic'
  },
  description: 'Kynetic AI client portal',
  robots: { index: false, follow: false }
};

export const viewport: Viewport = {
  themeColor: '#faf8f5',
  // SPEC-6-07: standalone mode draws under the notch and respects env(safe-area-inset-*).
  viewportFit: 'cover'
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Set by src/proxy.ts; the theme script needs it to run under the nonce-based CSP.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const pwa = getEnv().PWA_ENABLED;
  return (
    <html lang='en' suppressHydrationWarning data-theme={THEME} className={fontVariables}>
      {pwa ? (
        <>
          <link rel='manifest' href='/manifest.webmanifest' />
          <link rel='apple-touch-icon' href='/pwa/apple-touch-icon.png' />
          <meta name='apple-mobile-web-app-capable' content='yes' />
          <meta name='apple-mobile-web-app-title' content='Kynetic' />
          <meta name='apple-mobile-web-app-status-bar-style' content='default' />
        </>
      ) : null}
      <body className='bg-background overflow-x-hidden overscroll-none font-sans antialiased'>
        {/* The library finds its bar by role="bar", which is not an ARIA role, so the bar is also
            hidden from screen readers. Removing the role breaks every client-side navigation. */}
        <NextTopLoader
          color='var(--primary)'
          showSpinner={false}
          template='<div class="bar" role="bar" aria-hidden="true"><div class="peg"></div></div>'
        />
        <NuqsAdapter>
          {/* Light by default; the choice is the user's, so the system setting is never followed (DC-040). */}
          <ThemeProvider
            attribute='class'
            defaultTheme='light'
            enableSystem={false}
            disableTransitionOnChange
            enableColorScheme
            nonce={nonce}
          >
            <Providers>
              <Toaster />
              {children}
            </Providers>
          </ThemeProvider>
        </NuqsAdapter>
      </body>
    </html>
  );
}
