import { describe, expect, it } from 'vitest';
import { formDefinitionSchema, publishProblems, validateValues } from '@/server/forms/definition';

const f = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  type: 'text',
  label: key,
  ...extra
});

describe('form definition schema', () => {
  it('SPEC-5-01-A2 refuses duplicate keys, doubly mapped targets, forward logic, pre-ticked consent', () => {
    const bad = (d: unknown) => formDefinitionSchema.safeParse(d).success;
    expect(bad({ fields: [f('a'), f('a')] })).toBe(false);
    expect(bad({ fields: [f('a', { mapsTo: 'phone' }), f('b', { mapsTo: 'phone' })] })).toBe(false);
    expect(
      bad({
        fields: [f('a'), f('b')],
        logic: [{ show: 'a', when: { field: 'b', op: 'eq', value: 'x' } }]
      })
    ).toBe(false);
    expect(
      bad({
        fields: [f('a')],
        consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms', defaultChecked: true }] }
      })
    ).toBe(false);
    expect(
      bad({
        fields: [f('a')],
        consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms', required: true }] }
      })
    ).toBe(false);
    expect(
      bad({
        fields: [f('a')],
        consent: { blocks: [{ wordingKey: 'sms_marketing', channel: 'sms' }] }
      })
    ).toBe(true);
  });

  it('SPEC-5-01-A9 hidden conditional fields are neither required nor accepted', () => {
    const def = formDefinitionSchema.parse({
      fields: [
        f('kind', {
          type: 'select',
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' }
          ]
        }),
        f('more', { required: true })
      ],
      logic: [{ show: 'more', when: { field: 'kind', op: 'eq', value: 'b' } }]
    });
    expect(validateValues(def, { kind: 'a' }).errors).toEqual({});
    expect(validateValues(def, { kind: 'a', more: 'x' }).errors).toEqual({
      more: ['hidden_field']
    });
    expect(validateValues(def, { kind: 'b' }).errors).toEqual({ more: ['required'] });
  });

  it('SPEC-5-01-A12 labels asking for card or social security numbers block publishing', () => {
    const def = formDefinitionSchema.parse({
      fields: [
        f('p', { type: 'phone', mapsTo: 'phone' }),
        f('s', { label: 'Social Security number' })
      ]
    });
    expect(publishProblems(def)).toEqual(['forbidden_label:s']);
  });
});
