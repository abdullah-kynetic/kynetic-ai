import type { Sql } from 'postgres';

const DAY = 86_400_000;
const NEWEST = Date.UTC(2026, 11, 20, 18);
// The first ones are what the screenshots show; the rest only make the library large.
const NAMED: [string, string][] = [
  ['agreement', 'Sample service agreement'],
  ['proposal', 'Sample kitchen remodel estimate'],
  ['agreement', 'Sample signed contract'],
  ['report', 'Sample monthly report'],
  ['invoice', 'Sample deposit invoice'],
  ['other', 'Sample warranty sheet']
];
const FILLER = ['proposal', 'report', 'invoice', 'other'];

/** Made up documents for one tenant. No files are stored: only the rows the list reads. */
export async function seedDocumentLibrary(
  sql: Sql,
  tenantId: string,
  count: number
): Promise<void> {
  const rows = Array.from({ length: count }, (_, i) => {
    const [kind, title] = NAMED[i] ?? [FILLER[i % FILLER.length]!, `Sample file ${i + 1}`];
    return {
      tenant_id: tenantId,
      kind,
      title,
      file_key: `${tenantId}/documents/sample-${i}/document.pdf`,
      created_at: new Date(NEWEST - i * DAY)
    };
  });
  await sql`insert into tenant_documents ${sql(rows)}`;
}
