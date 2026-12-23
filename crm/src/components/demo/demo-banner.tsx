import { BANNER_TEXT } from '@/server/demo/sample-remodeling';

/**
 * Shown on every page of a sample demo tenant (Demo-Spec D15). Plain text that wraps on a phone,
 * never hidden at any width, and a status role so a screen reader hears it once per page.
 */
export function DemoBanner() {
  return (
    <div
      role='status'
      data-testid='demo-banner'
      className='border-b border-amber-300 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-950'
    >
      {BANNER_TEXT}
    </div>
  );
}
