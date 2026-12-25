import { domainOf, evidence, today, type PassiveFetcher } from './passive';
import type { CollectorResult } from './types';

// P13: does the business's domain show in the first 10 public results for "<service> <city>"? GET read of
// a public results page. A blocked or challenged page is unknown. The AI answer check is a manual step.

export function serviceTerm(category: string | undefined): string {
  const c = (category ?? '').toLowerCase();
  const map: [string, string][] = [
    ['kitchen', 'kitchen remodeler'],
    ['bath', 'bathroom remodeler'],
    ['roof', 'roofer'],
    ['window', 'window replacement'],
    ['addition', 'home addition contractor'],
    ['floor', 'flooring contractor']
  ];
  return map.find(([k]) => c.includes(k))?.[1] ?? 'home remodeler';
}

export function parseDomains(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/class="result__a"[^>]+href="([^"]+)"/gi)) {
    let href = m[1];
    try {
      href = new URL(href, 'https://duckduckgo.com').searchParams.get('uddg') ?? href;
    } catch {
      /* keep */
    }
    out.push(domainOf(href));
  }
  return out;
}

export type SearchData = {
  query: string;
  position: number | null;
  resultsSeen: number;
  inTop10: boolean;
};

export async function collectSearch(
  input: { website: string; city?: string; category?: string },
  fetcher: PassiveFetcher,
  now: Date = new Date()
): Promise<CollectorResult<Partial<SearchData>>> {
  const checkedAt = today(now);
  if (!input.website || !input.city)
    return {
      collector: 'search',
      status: 'unknown',
      checkedAt,
      data: {},
      evidence: [],
      note: 'needs a website and a city'
    };
  const query = `${serviceTerm(input.category)} ${input.city}`;
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const page = await fetcher(url);
  if (page.status !== 200 || !page.text.includes('result__a'))
    return {
      collector: 'search',
      status: 'unknown',
      checkedAt,
      data: { query },
      evidence: [],
      note: 'search page unavailable or challenged'
    };
  const doms = parseDomains(page.text).slice(0, 10);
  const idx = doms.indexOf(domainOf(input.website));
  const position = idx >= 0 ? idx + 1 : null;
  return {
    collector: 'search',
    status: 'ok',
    checkedAt,
    data: { query, position, resultsSeen: doms.length, inTop10: position !== null },
    evidence: [evidence(url, `public search results for: ${query}`, checkedAt)],
    note: ''
  };
}
