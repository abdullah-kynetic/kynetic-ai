import type { Page } from '@playwright/test';

/**
 * Waits until React has revealed every streamed Suspense boundary on the page.
 *
 * A page with a loading.tsx streams its content into a hidden `<div hidden id="S:n">` and React
 * then moves it into place. While that reveal is batched, the page can briefly hold the content
 * twice: the visible copy and the hidden one. A locator read in that window matches both and fails
 * strict mode. Waiting for the reveal to finish reads the page as a person would see it.
 */
export async function waitForStreamedContent(page: Page) {
  await page.waitForFunction(() => {
    if (document.querySelector('div[hidden][id^="S:"]')) return false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    while (walker.nextNode()) {
      const data = (walker.currentNode as Comment).data;
      // $? is a boundary still waiting for its content, $~ one whose reveal is queued.
      if (data === '$?' || data === '$~') return false;
    }
    return true;
  });
}
