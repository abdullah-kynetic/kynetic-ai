import { test } from "./fixtures";

// TEMPORARY diagnostic for the History tab flake at 390 px. Removed before merge.
test("DIAG history duplicate at 390 px", async ({
  authenticatedPage: page,
}) => {
  test.setTimeout(180_000);
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning")
      console.log(`DIAG console.${m.type()}: ${m.text().slice(0, 400)}`);
  });
  page.on("pageerror", (e) =>
    console.log(`DIAG pageerror: ${String(e).slice(0, 400)}`),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  for (let round = 0; round < 10; round++) {
    await page.goto("/dashboard/contacts");
    const href = await page
      .locator(
        'a[href^="/dashboard/contacts/"]:not([href*="import"]):not([href*="new"]):not([href*="merge"])',
      )
      .first()
      .getAttribute("href");
    await page.goto(href!, { waitUntil: "commit" });
    const seen: string[] = [];
    for (let i = 0; i < 30; i++) {
      const snap = await page.evaluate(() => {
        const path = (el: Element) => {
          const parts: string[] = [];
          let n: Element | null = el;
          while (n && n !== document.documentElement) {
            parts.push(
              `${n.tagName.toLowerCase()}${n.id ? "#" + n.id : ""}${n.hasAttribute("hidden") ? "[hidden]" : ""}`,
            );
            n = n.parentElement;
          }
          return parts.slice(0, 8).join("<");
        };
        const cards = Array.from(document.querySelectorAll("#history"));
        const segs = Array.from(
          document.querySelectorAll('div[hidden][id^="S:"]'),
        ).map((s) => `${s.id}:${s.textContent?.length ?? 0}`);
        const comments: string[] = [];
        const walker = document.createTreeWalker(
          document.body,
          NodeFilter.SHOW_COMMENT,
        );
        while (walker.nextNode()) {
          const d = (walker.currentNode as Comment).data;
          if (d.startsWith("$")) comments.push(d);
        }
        return JSON.stringify({
          rs: document.readyState,
          n: cards.length,
          cards: cards.map((c) => ({
            vis: (c as HTMLElement).offsetParent !== null,
            p: path(c),
          })),
          segs,
          comments,
        });
      });
      if (seen[seen.length - 1] !== snap) {
        seen.push(snap);
        console.log(`DIAG r${round} t${i * 200}ms ${snap}`);
      }
      await page.waitForTimeout(200);
    }
  }
});
