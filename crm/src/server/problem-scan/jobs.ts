import { domainOf, evidence, isChallenge, normUrl, today, type PassiveFetcher } from './passive';
import type { CollectorResult, Evidence } from './types';

// Public postings for office, admin or receptionist roles (P14). Free GET reads only: the business's own
// careers page, then a public web search results page. A blocked search is unknown, never "no jobs".

const ROLE_RE =
  /office\s+(manager|administrator|admin|assistant|coordinator)|receptionist|front\s+desk|administrative\s+(assistant|coordinator)|customer\s+service\s+(rep|representative)|dispatcher|scheduler/gi;
const CAREER_PATHS = ['/careers', '/jobs', '/join-our-team', '/employment', '/work-with-us'];

export const rolesIn = (text: string) =>
  [...new Set([...text.matchAll(ROLE_RE)].map((m) => m[0].toLowerCase()))].toSorted();

export function searchUrl(name: string, city: string): string {
  const q = `"${name}" ${city} (receptionist OR "office manager" OR "administrative assistant") job`;
  return `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
}

export type Posting = {
  source: 'own careers page' | 'public web search';
  url: string;
  roles: string[];
};

export function parseSearchResults(
  html: string,
  name: string
): { title: string; url: string; roles: string[] }[] {
  const out: { title: string; url: string; roles: string[] }[] = [];
  const re =
    /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]+class="result__a"|$)/gi;
  for (const m of html.matchAll(re)) {
    const title = m[2].replace(/<[^>]+>/g, '');
    const blob = `${title} ${m[3].replace(/<[^>]+>/g, ' ').slice(0, 400)}`;
    const roles = rolesIn(blob);
    if (!blob.toLowerCase().includes(name.toLowerCase()) || roles.length === 0) continue;
    let url = m[1];
    try {
      const u = new URL(url, 'https://duckduckgo.com');
      url = u.searchParams.get('uddg') ?? url;
    } catch {
      /* keep the raw link */
    }
    out.push({ title: title.trim(), url, roles });
  }
  return out;
}

export async function collectJobs(
  input: { name: string; website: string; city?: string },
  fetcher: PassiveFetcher,
  opts: { search?: boolean; careersLinks?: string[]; now?: Date } = {}
): Promise<CollectorResult<{ postings: Posting[]; searched: boolean }>> {
  const now = opts.now ?? new Date();
  const checkedAt = today(now);
  const base = normUrl(input.website);
  const found: Posting[] = [];
  const ev: Evidence[] = [];
  let tried = 0;
  if (base) {
    const candidates = [
      ...(opts.careersLinks ?? []).filter((l) => domainOf(l) === domainOf(base)),
      ...CAREER_PATHS.map((p) => new URL(p, base).toString())
    ];
    for (const url of [...new Set(candidates)].slice(0, 6)) {
      const page = await fetcher(url);
      tried += 1;
      if (page.status === 200 && !isChallenge(page)) {
        const roles = rolesIn(page.text.replace(/<[^>]+>/g, ' '));
        if (roles.length) {
          found.push({ source: 'own careers page', url: page.finalUrl, roles });
          ev.push(
            evidence(page.finalUrl, 'office role on the business’s own careers page', checkedAt)
          );
          break;
        }
      }
    }
  }
  let searched = false;
  if (opts.search !== false && !found.length) {
    const page = await fetcher(searchUrl(input.name, input.city ?? ''));
    if (page.status === 200 && page.text.includes('result__a')) {
      searched = true;
      for (const h of parseSearchResults(page.text, input.name.split(',')[0])) {
        found.push({ source: 'public web search', url: h.url, roles: h.roles });
        ev.push(
          evidence(
            h.url,
            `job posting found by public web search: ${h.title.slice(0, 80)}`,
            checkedAt
          )
        );
      }
    }
  }
  if (found.length)
    return {
      collector: 'jobs',
      status: 'ok',
      checkedAt,
      data: { postings: found, searched },
      evidence: ev,
      note: ''
    };
  if (searched || tried)
    return {
      collector: 'jobs',
      status: searched ? 'ok' : 'unknown',
      checkedAt,
      data: { postings: [], searched },
      evidence: [],
      note: searched ? 'no office-role posting seen' : 'search unavailable; careers pages had none'
    };
  return {
    collector: 'jobs',
    status: 'unknown',
    checkedAt,
    data: { postings: [], searched: false },
    evidence: [],
    note: 'no website and search unavailable'
  };
}
