/** Small RFC 4180 CSV reader and the column names the outreach import accepts. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export const OUTREACH_FIELDS = [
  'business_name',
  'owner_name',
  'owner_phone',
  'business_phone',
  'email',
  'website',
  'linkedin',
  'instagram',
  'city',
  'state',
  'metro',
  'rank',
  'main_problem',
  'second_problem',
  'custom_project_url',
  'loom_url',
  'source',
  'notes'
] as const;
export type OutreachField = (typeof OUTREACH_FIELDS)[number];

const ALIASES: Record<OutreachField, string[]> = {
  business_name: ['business_name', 'business', 'company', 'company_name', 'name'],
  owner_name: ['owner_name', 'owner', 'owner_full_name'],
  owner_phone: ['owner_phone', 'owner_cell', 'owner_mobile', 'cell', 'mobile'],
  business_phone: ['business_phone', 'phone', 'main_phone', 'office_phone'],
  email: ['email', 'owner_email'],
  website: ['website', 'site', 'url', 'domain'],
  linkedin: ['linkedin', 'linkedin_url'],
  instagram: ['instagram', 'instagram_url', 'ig'],
  city: ['city'],
  state: ['state', 'st'],
  metro: ['metro', 'market', 'metro_area'],
  rank: ['rank', 'rank_in_metro', 'metro_rank', 'priority'],
  main_problem: ['main_problem', 'problem', 'primary_problem'],
  second_problem: ['second_problem', 'secondary_problem'],
  custom_project_url: ['custom_project_url', 'project_url', 'custom_project'],
  loom_url: ['loom_url', 'loom', 'video_url'],
  source: ['source', 'lead_source'],
  notes: ['notes', 'note']
};

const norm = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Maps a header row to canonical fields. Unknown columns are reported, not guessed. */
export function mapHeaders(header: string[]): {
  index: Partial<Record<OutreachField, number>>;
  unknown: string[];
} {
  const index: Partial<Record<OutreachField, number>> = {};
  const unknown: string[] = [];
  header.forEach((h, i) => {
    const n = norm(h);
    const field = OUTREACH_FIELDS.find((f) => ALIASES[f].includes(n));
    if (field && index[field] === undefined) index[field] = i;
    else if (n) unknown.push(h.trim());
  });
  return { index, unknown };
}
