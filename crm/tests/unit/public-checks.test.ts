import { describe, expect, it } from 'vitest';
import { BUDGET, RESERVED_SLUGS } from '../../src/lib/public-surface/budget';
import {
  checkBrandContrast,
  checkDocument,
  checkWeight,
  runPublishChecks
} from '../../src/lib/public-surface/checks';
import { contrastRatio } from '../../src/lib/public-surface/color';
import {
  DEFAULT_BRAND,
  esc,
  safeHref,
  shell,
  publicHeaders
} from '../../src/lib/public-surface/html';
import { renderTemplate, SURFACES } from '../fixtures/public-surfaces';

// SPEC-5-07-A5: each static check fails on a fixture that breaks it and passes on one that does not.

const page = (body: string, head = '<title>T</title>') =>
  `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
const result = (html: string, check: string) =>
  checkDocument(html).find((r) => r.check === check)!.status;
const GOOD =
  '<main><h1>Hi</h1><h2>Next</h2><img src="/a.png" width="10" height="10" alt="A roof"><a href="/x">Our services</a></main>';

describe('static checks (SPEC-5-07-A5)', () => {
  it('passes a clean page on every check', () => {
    expect(checkDocument(page(GOOD)).filter((r) => r.status !== 'pass')).toEqual([]);
  });
  it('fails a skipped heading level and a second h1', () => {
    expect(result(page('<h1>A</h1><h3>B</h3>'), 'heading_order')).toBe('fail');
    expect(result(page('<h1>A</h1><h1>B</h1>'), 'heading_order')).toBe('fail');
    expect(result(page('<h2>A</h2>'), 'heading_order')).toBe('fail');
  });
  it('fails an image with no alt attribute but accepts a decorative empty alt', () => {
    expect(result(page('<h1>A</h1><img src="/a.png" width="1" height="1">'), 'alt_text')).toBe(
      'fail'
    );
    expect(
      result(page('<h1>A</h1><img src="/a.png" width="1" height="1" alt="">'), 'alt_text')
    ).toBe('pass');
  });
  it('fails images without width and height', () => {
    expect(result(page('<h1>A</h1><img src="/a.png" alt="x">'), 'image_size_attrs')).toBe('fail');
  });
  it('fails generic or empty link text', () => {
    expect(result(page('<h1>A</h1><a href="/x">click here</a>'), 'link_text')).toBe('fail');
    expect(result(page('<h1>A</h1><a href="/x">Read more</a>'), 'link_text')).toBe('fail');
    expect(result(page('<h1>A</h1><a href="/x"></a>'), 'link_text')).toBe('fail');
  });
  it('fails an unlabeled input and accepts label-for and wrapping labels', () => {
    expect(result(page('<h1>A</h1><input type="text" name="q">'), 'form_labels')).toBe('fail');
    expect(
      result(page('<h1>A</h1><label for="q">Q</label><input id="q" type="text">'), 'form_labels')
    ).toBe('pass');
    expect(
      result(page('<h1>A</h1><label><input type="checkbox" name="c">Agree</label>'), 'form_labels')
    ).toBe('pass');
  });
  it('fails a phone or email field without an autocomplete token', () => {
    expect(
      result(page('<h1>A</h1><label for="p">P</label><input id="p" type="tel">'), 'autocomplete')
    ).toBe('fail');
  });
  it('fails any third-party request, script, or motion', () => {
    expect(
      result(
        page('<h1>A</h1><img src="https://cdn.example.com/a.png" width="1" height="1" alt="x">'),
        'third_party'
      )
    ).toBe('fail');
    expect(
      result(
        page(
          '<h1>A</h1>',
          '<title>T</title><link rel="stylesheet" href="https://fonts.googleapis.com/css">'
        ),
        'third_party'
      )
    ).toBe('fail');
    expect(result(page('<h1>A</h1><script>1</script>'), 'no_script')).toBe('fail');
    expect(result(page('<h1>A</h1><button onclick="x()">Go</button>'), 'no_script')).toBe('fail');
    expect(result(page('<h1>A</h1><video autoplay></video>'), 'no_motion')).toBe('fail');
    expect(result(page('<h1>A</h1><div class="carousel"></div>'), 'no_motion')).toBe('fail');
  });
  it('fails a missing title or lang', () => {
    expect(
      result('<!doctype html><html><head></head><body><h1>A</h1></body></html>', 'title_lang')
    ).toBe('fail');
  });
});

describe('weight and contrast', () => {
  it('fails over-budget pages and warns above 80 percent', () => {
    const noisy = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `<p>${i}-${Math.random().toString(36)}${Math.random().toString(36)}</p>`
      ).join('');
    expect(checkWeight(page(noisy(30000)), 'survey')[0]!.status).toBe('fail');
    expect(checkWeight(page('<h1>A</h1>'), 'survey')[0]!.status).toBe('pass');
    expect(checkWeight(page('<h1>A</h1>'), 'page', BUDGET.imageBytes.total + 1)[1]!.status).toBe(
      'fail'
    );
    expect(checkWeight(page('<h1>A</h1>'), 'page', 10, BUDGET.imageBytes.hero + 1)[1]!.status).toBe(
      'fail'
    );
  });
  it('fails more than 15 requests', () => {
    const imgs = Array.from(
      { length: 15 },
      () => '<img src="/a.png" width="1" height="1" alt="x">'
    ).join('');
    expect(
      checkWeight(page(`<h1>A</h1>${imgs}`), 'page').find((r) => r.check === 'requests')!.status
    ).toBe('fail');
  });
  it('measures WCAG contrast and rejects a low-contrast brand pair', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(checkBrandContrast(DEFAULT_BRAND).status).toBe('pass');
    // The raw burnt orange is too light for white button text (about 3.8:1).
    expect(checkBrandContrast({ ...DEFAULT_BRAND, accent: '#D9662A' }).status).toBe('fail');
    expect(checkBrandContrast({ ...DEFAULT_BRAND, ink: '#aaaaaa' }).status).toBe('fail');
  });
});

describe('every seeded public surface (SPEC-5-07-A1/A2 static half)', () => {
  for (const s of SURFACES) {
    it(`${s.name} passes every blocking check and stays in budget`, () => {
      const report = runPublishChecks({ html: s.html, kind: s.kind, brand: DEFAULT_BRAND });
      expect(report.results.filter((r) => r.status === 'fail')).toEqual([]);
      expect(report.blocking).toBe(false);
      const w = report.results.find((r) => r.check === 'weight')!;
      expect((w.detail as { bytes: number }).bytes).toBeLessThan(
        (w.detail as { budget: number }).budget * BUDGET.warnShare
      );
    });
  }
});

describe('html helpers', () => {
  it('escapes everything and only allows safe link schemes', () => {
    expect(esc('<script>"x"&\'y\'</script>')).toBe(
      '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;'
    );
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,x',
      'http://x.test',
      '//evil.test/x',
      ' JaVaScRiPt:1',
      '#',
      '#"onclick=x'
    ])
      expect(safeHref(bad)).toBe('#');
    for (const ok of [
      'https://a.test/x',
      'tel:+15550100199',
      'mailto:a@b.test',
      '/privacy',
      '#quote'
    ])
      expect(safeHref(ok)).toBe(ok);
  });
  it('the hero button of a page with a form links to the form, not the top of the page', () => {
    expect(renderTemplate('remodeler-lead').html).toContain(
      '<a class="btn" href="#quote">Get a free quote</a>'
    );
  });
  it('pins the stylesheet by hash and sets the specified headers', () => {
    const s = shell({ title: 'x', body: '<main><h1>x</h1></main>' });
    const h = publicHeaders('survey', { cssHash: s.cssHash });
    expect(h['Content-Security-Policy']).toBe(
      `default-src 'self'; style-src '${s.cssHash}'; img-src 'self'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'self'; frame-ancestors 'none'`
    );
    expect(h['Referrer-Policy']).toBe('no-referrer');
    expect(publicHeaders('page', { cssHash: s.cssHash })['Referrer-Policy']).toBe(
      'strict-origin-when-cross-origin'
    );
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(RESERVED_SLUGS).toContain('api');
  });
});
