// SPEC-SEO: rank and citation checks behind a provider interface. Only the stub exists. It is
// deterministic, never touches the network and never reads or writes anything outside its inputs.
import { getEnv } from '../../env';
import { AppError } from '../../errors';

export type CitationStatus = 'listed' | 'missing' | 'inconsistent';

export interface SeoProvider {
  readonly name: string;
  /** Position 1..100, or null when the business is not in the top 100. */
  checkRank(keyword: string, location: string): Promise<{ position: number | null }>;
  checkCitation(directory: string, businessKey: string): Promise<{ status: CitationStatus }>;
}

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text.trim().toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
}

const norm = (v: string) => v.trim().toLowerCase();

export class StubSeoProvider implements SeoProvider {
  readonly name = 'stub';
  async checkRank(keyword: string, location: string) {
    const h = hash(`rank|${norm(keyword)}|${norm(location)}`);
    // About one in five is outside the top 100, the rest land between 1 and 60.
    return { position: h % 5 === 0 ? null : (h % 60) + 1 };
  }
  async checkCitation(directory: string, businessKey: string) {
    const h = hash(`cite|${norm(directory)}|${norm(businessKey)}`) % 10;
    const status: CitationStatus = h < 6 ? 'listed' : h < 8 ? 'inconsistent' : 'missing';
    return { status };
  }
}

/** Directories the citation check covers. Fixed list so a report compares like with like. */
export const SEO_DIRECTORIES = [
  'Google Business Profile',
  'Apple Business Connect',
  'Bing Places',
  'Yelp',
  'Facebook',
  'Angi',
  'Better Business Bureau',
  'Nextdoor'
] as const;

/** Stub mode returns the stub. Live mode has no SEO provider yet, so it fails closed. */
export function getSeoProvider(): SeoProvider {
  if (getEnv().PROVIDER_MODE === 'stub') return new StubSeoProvider();
  throw new AppError('PROVIDER_ERROR', {
    message: 'No live SEO provider is configured. Set PROVIDER_MODE=stub.'
  });
}
