import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertPublicUrl,
  chooseColors,
  cssLinks,
  extractColors,
  normalizeColor,
  parseBrandHtml,
  pullBrand,
  type Fetcher
} from '@/server/demo-generator/brand-pull';
import {
  parseBrandCheckAnswer,
  routeBrandCheck,
  runBrandCheck
} from '@/server/demo-generator/brand-check';
import { buildCustomValues } from '@/server/demo-generator/custom-values';
import { manualCard } from '@/server/demo-generator/problem-card';

const html = readFileSync('tests/fixtures/demo-generator/sample-site.html', 'utf8');
const css = readFileSync('tests/fixtures/demo-generator/sample-site.css', 'utf8');
const URL0 = 'https://www.northstarkb.test/';

describe('brand pull parsing on saved sample HTML', () => {
  const b = parseBrandHtml(html, css, URL0);
  it('pulls the name with its source', () => {
    expect(b.name).toEqual({ value: 'Northstar Kitchen & Bath', source: `${URL0} (og:site_name)` });
  });
  it('pulls the header logo, favicon, phone, services, reviews link and socials', () => {
    expect(b.logoUrl?.value).toBe('https://www.northstarkb.test/img/northstar-logo.svg');
    expect(b.faviconUrl?.value).toBe('https://www.northstarkb.test/favicon.png');
    expect(b.phone?.value).toBe('(972) 555-0148');
    expect(b.services?.value).toEqual(
      expect.arrayContaining([
        'Kitchen Remodeling',
        'Bathroom Remodeling',
        'Whole Home Renovations'
      ])
    );
    expect(b.reviewsLink?.value).toContain('g.page');
    expect(b.socials.map((s) => new URL(s.value).hostname)).toEqual([
      'www.facebook.com',
      'www.instagram.com'
    ]);
  });
  it('picks brand colors from CSS variables and records where each came from', () => {
    expect(b.colors.primary.value).toBe('#1f6f5c');
    expect(b.colors.primary.source).toContain(URL0);
    expect(b.colors.accent?.value).toBe('#e0a030');
    expect(b.usedFallbackColors).toBe(false);
    expect(b.textLogo).toBe(false);
  });
  it('normalizes colors and finds linked stylesheets', () => {
    expect(normalizeColor('#abc')).toBe('#aabbcc');
    expect(normalizeColor('rgb(224, 160, 48)')).toBe('#e0a030');
    expect(cssLinks(html, URL0)).toEqual(['https://www.northstarkb.test/css/site.css']);
    expect(extractColors(html, css).themeColor).toBe('#1f6f5c');
  });
  it('falls back to Kynetic colors and a text logo when nothing usable is found', () => {
    const empty = parseBrandHtml(
      '<html><head><title>Plain</title></head><body>hello</body></html>',
      '',
      URL0
    );
    expect(empty.usedFallbackColors).toBe(true);
    expect(empty.textLogo).toBe(true);
    expect(empty.colors.primary.value).toBe('#d9662a');
    expect(chooseColors(extractColors('', ''), URL0).dark?.value).toBe('#281f1c');
  });
});

describe('pullBrand', () => {
  const ok: Fetcher = async (url) =>
    url.endsWith('site.css')
      ? { status: 200, text: css, finalUrl: url }
      : { status: 200, text: html, finalUrl: URL0 };
  it('reads the homepage and linked CSS', async () => {
    const b = await pullBrand('Northstar', 'northstarkb.test', ok);
    expect(b.colors.primary.value).toBe('#1f6f5c');
  });
  it('falls back (never throws) when the site is unreachable, errors, or shows a bot challenge', async () => {
    expect((await pullBrand('N', 'x.test', async () => null)).usedFallbackColors).toBe(true);
    expect(
      (
        await pullBrand('N', 'x.test', async () => ({ status: 403, text: '', finalUrl: 'x' }))
      ).notes.join(' ')
    ).toMatch(/403/);
    const blocked = await pullBrand('N', 'x.test', async () => ({
      status: 200,
      text: '<html>Just a moment...</html>',
      finalUrl: 'x'
    }));
    expect(blocked.notes.join(' ')).toMatch(/blocked/);
    expect(blocked.name?.value).toBe('N');
  });
  it('refuses private and local addresses', async () => {
    await expect(assertPublicUrl('http://localhost:3000')).rejects.toThrow();
    await expect(assertPublicUrl('http://127.0.0.1/')).rejects.toThrow();
    await expect(assertPublicUrl('http://10.0.0.5/')).rejects.toThrow();
    await expect(assertPublicUrl('ftp://example.com/')).rejects.toThrow();
  });
});

describe('automatic brand check confidence routing (claude -p mocked)', () => {
  const brand = parseBrandHtml(html, css, URL0);
  const values = buildCustomValues({
    slug: 'northstar',
    businessName: 'Northstar Kitchen & Bath',
    website: URL0,
    metro: 'dfw',
    brand,
    card: manualCard({ name: 'N', website: URL0, metro: 'dfw', mainProblem: 'P3' })
  });
  const shots = { desktop: '/tmp/d.jpg', mobile: '/tmp/m.jpg' };
  const answer = (c: string) => async () => ({
    ok: true as const,
    text: `Here you go: {"confidence":"${c}","reason":"Name and colors match."}`
  });

  it('high and medium build right away', async () => {
    for (const c of ['high', 'medium']) {
      const out = await runBrandCheck({ values, screenshots: shots, run: answer(c) });
      expect(out.kind).toBe('checked');
      if (out.kind === 'checked') expect(routeBrandCheck(out.check)).toBe('build');
    }
  });
  it('low pauses that demo for a brand review', async () => {
    const out = await runBrandCheck({ values, screenshots: shots, run: answer('low') });
    if (out.kind !== 'checked') throw new Error('expected checked');
    expect(routeBrandCheck(out.check)).toBe('needs_brand_review');
  });
  it('an unreadable answer counts as low, never as a pass', () => {
    expect(parseBrandCheckAnswer('I think it looks fine').confidence).toBe('low');
    expect(parseBrandCheckAnswer('{"confidence":"great","reason":"x"}').confidence).toBe('low');
  });
  it('records not_checked and continues when screenshots or claude -p are not available', async () => {
    const a = await runBrandCheck({ values, screenshots: null, run: answer('high') });
    const b = await runBrandCheck({ values, screenshots: shots, run: null });
    for (const o of [a, b]) {
      expect(o.kind).toBe('not_checked');
      if (o.kind === 'not_checked') expect(routeBrandCheck(o.check)).toBe('build');
    }
  });
  it('reports a usage limit instead of guessing', async () => {
    const out = await runBrandCheck({
      values,
      screenshots: shots,
      run: async () => ({
        ok: false,
        kind: 'usage_limit',
        resetAt: '2099-01-01T00:00:00.000Z',
        message: 'limit'
      })
    });
    expect(out).toEqual({ kind: 'limit', resetAt: '2099-01-01T00:00:00.000Z' });
  });
});

describe('readable brand colors (WCAG AA)', () => {
  it('puts dark text on a light brand color and white on a dark one, and never low-contrast text on white', async () => {
    const { readableOn, inkOnWhite, contrastRatio } =
      await import('@/server/demo-generator/brand-pull');
    expect(readableOn('#d9662a')).toBe('#1a1a1a');
    expect(readableOn('#1f6f5c')).toBe('#ffffff');
    expect(contrastRatio('#d9662a', readableOn('#d9662a'))).toBeGreaterThanOrEqual(4.5);
    expect(inkOnWhite('#f2d36b', '#281f1c')).toBe('#281f1c');
    expect(inkOnWhite('#1f6f5c', '#281f1c')).toBe('#1f6f5c');
  });
});
