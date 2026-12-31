import * as React from 'react';

const MOBILE_BREAKPOINT = 768;
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`;

/**
 * False on the server and during hydration. The real answer is set in a transition: an urgent update
 * here would force React to hydrate the whole page in one block, which freezes taps on a phone.
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(false);
  React.useEffect(() => {
    const mql = window.matchMedia(QUERY);
    const update = () => React.startTransition(() => setIsMobile(mql.matches));
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);
  return isMobile;
}
