import { z } from 'zod';
import type { ClaudeRunner } from './claude-runner';
import type { CustomValues } from './custom-values';

// Automatic brand check: screenshots of the prospect's homepage are compared with the pulled name, logo
// and colors by an AI vision check (claude -p). High or medium builds right away. Low pauses that one demo.

export type Confidence = 'high' | 'medium' | 'low' | 'not_checked';
export type BrandCheck = { confidence: Confidence; reason: string };

const answerSchema = z.object({
  confidence: z.enum(['high', 'medium', 'low']),
  reason: z.string().min(1).max(600)
});

export function brandCheckPrompt(
  v: CustomValues,
  screenshotPaths: { desktop: string; mobile: string }
): string {
  return [
    'You are checking whether brand values pulled from a website match what the website really shows.',
    `Open and look at these two screenshots of the homepage: ${screenshotPaths.desktop} (desktop) and ${screenshotPaths.mobile} (mobile).`,
    'Pulled values to check:',
    `- Business name: ${v.business.name}`,
    `- Main color: ${v.business.colors.primary}`,
    `- Accent color: ${v.business.colors.accent}`,
    `- Logo: ${v.business.logo_url ? `file from ${v.business.logo_url}` : 'none found (a text logo will be used)'}`,
    'Does the name match the name on the site? Does the logo match the logo shown? Do the colors match the main colors?',
    'Do not contact anyone. Do not browse. Only look at the two screenshots.',
    'Answer with ONLY a JSON object on one line: {"confidence":"high|medium|low","reason":"one or two sentences"}.',
    'Use low when the name is different, the logo is a different brand, or the colors are clearly not the site colors.'
  ].join('\n');
}

/** Reads the answer. An answer that cannot be read counts as low, so the demo pauses rather than guesses. */
export function parseBrandCheckAnswer(text: string): BrandCheck {
  const m = /\{[^{}]*\}/.exec(text);
  if (m) {
    try {
      const parsed = answerSchema.safeParse(JSON.parse(m[0]));
      if (parsed.success) return parsed.data;
    } catch {
      // fall through
    }
  }
  return {
    confidence: 'low',
    reason: 'The brand check answer could not be read, so the demo is paused for a look.'
  };
}

export type BrandRoute = 'build' | 'needs_brand_review';

/** High, medium and not_checked build right away. Low pauses that one demo. */
export function routeBrandCheck(c: BrandCheck): BrandRoute {
  return c.confidence === 'low' ? 'needs_brand_review' : 'build';
}

export type BrandCheckOutcome =
  | { kind: 'checked'; check: BrandCheck }
  | { kind: 'limit'; resetAt: string | null }
  | { kind: 'not_checked'; check: BrandCheck };

export async function runBrandCheck(input: {
  values: CustomValues;
  screenshots: { desktop: string; mobile: string } | null;
  run: ClaudeRunner | null;
  cwd?: string;
}): Promise<BrandCheckOutcome> {
  if (!input.screenshots)
    return {
      kind: 'not_checked',
      check: { confidence: 'not_checked', reason: 'Screenshots were not available in this run.' }
    };
  if (!input.run)
    return {
      kind: 'not_checked',
      check: { confidence: 'not_checked', reason: 'claude -p was not available in this run.' }
    };
  const res = await input.run(brandCheckPrompt(input.values, input.screenshots), {
    cwd: input.cwd,
    allowRead: true,
    timeoutMs: 5 * 60_000
  });
  if (res.ok) return { kind: 'checked', check: parseBrandCheckAnswer(res.text) };
  if (res.kind === 'usage_limit') return { kind: 'limit', resetAt: res.resetAt };
  return {
    kind: 'not_checked',
    check: {
      confidence: 'not_checked',
      reason: `The check could not run: ${res.message.slice(0, 200)}`
    }
  };
}

/** Free headless screenshots (Playwright) of the homepage. Returns null when unavailable. */
export async function screenshotHomepage(
  url: string,
  outDir: string
): Promise<{ desktop: string; mobile: string } | null> {
  try {
    const { assertPublicUrl } = await import('./brand-pull');
    await assertPublicUrl(url);
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
      args: ['--no-sandbox']
    });
    try {
      const out: { desktop: string; mobile: string } = {
        desktop: `${outDir}/home-desktop.png`,
        mobile: `${outDir}/home-mobile.png`
      };
      for (const [key, viewport] of [
        ['desktop', { width: 1366, height: 800 }],
        ['mobile', { width: 390, height: 844 }]
      ] as const) {
        const page = await browser.newPage({ viewport });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(1500);
        // A bot-challenge page is not the real site: no screenshot, and no brand check from it.
        const text = (await page.evaluate(() => document.body?.innerText ?? '')).toLowerCase();
        if (
          text.length < 400 &&
          /(just a moment|verif|checking your browser|captcha|access denied|attention required)/.test(
            text
          )
        )
          return null;
        await page.screenshot({ path: out[key], type: 'jpeg', quality: 60 });
        await page.close();
      }
      return out;
    } finally {
      await browser.close();
    }
  } catch {
    return null;
  }
}
