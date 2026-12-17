import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { walk } from '../guards/lib';

// SPEC-5-03-A3: one intake path. The signed webhook and the hosted form both hand the lead to
// ingestLead; nothing under forms writes contacts, deals or consents itself.
const src = resolve(__dirname, '../../src');
const read = (p: string) => readFileSync(resolve(src, p), 'utf8');

function functionBody(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const next = text.indexOf('\nexport ', start + 1);
  return text.slice(start, next === -1 ? undefined : next);
}

const WRITES_LEAD_TABLES =
  /\.insert\(\s*(?:contacts|deals|dealContacts|consents)\s*\)|insert\s+into\s+(?:contacts|deals|deal_contacts|consents)\b/i;

describe('SPEC-5-03-A3 single ingest function', () => {
  it('SPEC-5-03-A3 the signed webhook and the form submit both call ingestLead', () => {
    expect(functionBody(read('server/leads/intake.ts'), 'handleLeadIntake')).toMatch(
      /\bingestLead\(/
    );
    expect(functionBody(read('server/forms/submit.ts'), 'submitForm')).toMatch(/\bingestLead\(/);
    // Both public form routes go through submitForm.
    for (const route of [
      'app/api/public/forms/[formId]/submit/route.ts',
      'app/(public)/f/[tenantSlug]/[formSlug]/submit/route.ts'
    ])
      expect(read(route), route).toMatch(/\bsubmitForm\(/);
  });

  it('SPEC-5-03-A3 nothing under forms or the public form routes writes lead tables directly', () => {
    const files = [
      ...walk(resolve(src, 'server/forms')),
      ...walk(resolve(src, 'app/api/public/forms')),
      ...walk(resolve(src, 'app/(public)/f'))
    ];
    expect(files.length).toBeGreaterThan(3);
    const offenders = files.filter((f) => WRITES_LEAD_TABLES.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the guard pattern catches a planted direct insert', () => {
    expect(WRITES_LEAD_TABLES.test('await tx.insert(contacts).values({})')).toBe(true);
    expect(WRITES_LEAD_TABLES.test('INSERT INTO consents (id) values (1)')).toBe(true);
    expect(WRITES_LEAD_TABLES.test('await tx.insert(formSubmissions).values({})')).toBe(false);
  });
});
