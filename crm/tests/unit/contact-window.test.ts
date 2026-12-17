import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkWindow, intersect } from '@/server/consent/quiet-hours';
import { dayBounds } from '@/server/settings/hours';

// SPEC-2-01-A9: staff availability (resource rules, exceptions, external busy time) decides when an
// appointment can be booked. It never feeds the outbound contact window, which comes only from the
// legal window, the tenant's own quiet hours and its business hours.

const SOURCES = ['src/server/outbound', 'src/server/consent'].flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `${dir}/${f}`)
);
SOURCES.push('src/server/settings/hours.ts');
const BOOKING_NAMES = [
  'availability_rules',
  'availabilityRules',
  'availability_exceptions',
  'availabilityExceptions',
  'serviceResources',
  'service_resources',
  'external_busy_blocks',
  'externalBusyBlocks',
  'external-calendar',
  'appointments/availability',
  'appointments/scheduling'
];

describe('SPEC-2-01 outbound call window', () => {
  it('SPEC-2-01-A9 the outbound gate, consent and business hours code never reads resource availability', () => {
    expect(SOURCES).toContain('src/server/outbound/gate.ts');
    expect(SOURCES).toContain('src/server/consent/can-contact.ts');
    for (const file of SOURCES) {
      const text = readFileSync(file, 'utf8');
      for (const name of BOOKING_NAMES)
        expect(text.includes(name), `${file} uses ${name}`).toBe(false);
    }
  });

  it('SPEC-2-01-A9 the call window depends on business hours and the timezone only', () => {
    // dayBounds takes hours, timezone and time: there is no argument a resource rule could widen.
    expect(dayBounds.length).toBe(3);
    const hours = { mon: [{ open: '09:00', close: '17:00' }] };
    const monday = new Date('2030-03-04T18:00:00Z');
    expect(dayBounds(hours, 'America/Denver', monday)).toEqual([
      { startMinute: 540, endMinute: 1020 }
    ]);
    expect(dayBounds({}, 'America/Denver', monday)).toEqual([]);
    // The tenant window can only narrow the legal window, never widen it.
    const legal = { startMinute: 8 * 60, endMinute: 21 * 60 };
    expect(intersect(legal, { startMinute: 6 * 60, endMinute: 23 * 60 })).toEqual(legal);
    // 06:30 local in Denver is outside the legal window whatever staff availability says.
    expect(checkWindow(new Date('2030-03-04T13:30:00Z'), 'America/Denver', legal).open).toBe(false);
  });
});
