// SPEC-PR-05. Reads the pricing form (GET query or POST fields) into the buildCatalogQuote input.
type Source = {
  getAll(name: string): string[];
  get(name: string): string | null;
};

const toCents = (v: string | null) => {
  const t = (v ?? '').trim();
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : Number.NaN;
};

export function readQuoteForm(src: Source, subject: { dealId: string }) {
  const systemKeys = [...new Set(src.getAll('system'))];
  const overrides = systemKeys.flatMap((key) => {
    const setupCents = toCents(src.get(`ovs_${key}`));
    const monthlyCents = toCents(src.get(`ovm_${key}`));
    if (setupCents === undefined && monthlyCents === undefined) return [];
    return [{ key, setupCents, monthlyCents, reason: src.get(`ovr_${key}`) ?? '' }];
  });
  const term = src.get('term');
  return {
    ...subject,
    systemKeys,
    overrides,
    term: term === '6' || term === '12' ? term : 'minimum',
    consentOnFile: src.get('consent') === 'yes'
  };
}
