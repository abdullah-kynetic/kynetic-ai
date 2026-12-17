import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// SPEC-6-02 section 10: the broadcast screens. Tenant A has email marketing on, the shared draft
// "Seed broadcast" (never test-sent, so its Review step shows blockers) and "Spring offer",
// part way through sending. Nothing is submitted here, so the seeded broadcasts never change.

const axeTags = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];
const calm =
  "*, *::before, *::after { transition: none !important; animation: none !important; }";

async function scan(page: Page, where: string): Promise<string[]> {
  await page.addStyleTag({ content: calm });
  const found: string[] = [];
  for (const [name, size] of [
    ["1280", { width: 1280, height: 900 }],
    ["390", { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(size);
    const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
    for (const v of results.violations)
      found.push(`${name} ${where}: ${v.id} (${v.impact})`);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    if (name === "390" && overflow > 0)
      found.push(`${name} ${where}: sideways scroll`);
  }
  return found;
}

test("SPEC-6-02-A12 the broadcast list, builder steps and report render at 1280 and 390 px with no axe violations", async ({
  authenticatedPage: page,
}) => {
  test.setTimeout(180_000);
  const found: string[] = [];

  await page.goto("/dashboard/email/broadcasts");
  await expect(
    page.getByRole("heading", { name: "Broadcasts", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Sending is off in this environment. You can build and preview.",
    ),
  ).toBeVisible();
  found.push(...(await scan(page, "list")));

  await page.setViewportSize({ width: 1280, height: 900 });
  const draftHref = await page
    .getByRole("link", { name: "Seed broadcast" })
    .first()
    .getAttribute("href");
  expect(draftHref).toBeTruthy();

  await page.goto(`${draftHref}?step=audience`);
  await expect(
    page.getByRole("navigation", { name: "Broadcast steps" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Contacts with any of these tags"),
  ).toBeVisible();
  found.push(...(await scan(page, "audience")));

  await page.goto(`${draftHref}?step=content`);
  await expect(page.getByLabel("Subject")).toBeVisible();
  found.push(...(await scan(page, "content")));

  await page.goto(`${draftHref}?step=review`);
  await expect(
    page.getByRole("button", { name: "Send test to me" }),
  ).toBeVisible();
  // getByRole skips the hidden copy React keeps while a streamed section swaps in; getByLabel
  // counts it and fails strict mode on a fast run (seen on main at 4dcac48).
  await expect(
    page.getByRole("checkbox", {
      name: "These people agreed to hear from us.",
    }),
  ).toBeVisible();
  // Blocked: no test email has been sent for the seeded draft.
  await expect(
    page.getByText("Send yourself a test email first."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Schedule" })).toBeDisabled();
  found.push(...(await scan(page, "review")));

  await page.goto("/dashboard/email/broadcasts");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Spring offer" }).first().click();
  await expect(
    page.getByText(
      "Sending: 240 of 1,000. Sends in small batches to protect your reputation.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  found.push(...(await scan(page, "report")));

  expect(found, found.join("\n")).toEqual([]);
});

test("SPEC-6-02-A12 a business without email marketing sees that it is off", async ({
  shopPage: page,
}) => {
  await page.goto("/dashboard/email/broadcasts");
  await expect(
    page.getByText("Email marketing is not on for your account."),
  ).toBeVisible();
  const found = await scan(page, "module off");
  expect(found, found.join("\n")).toEqual([]);
});
