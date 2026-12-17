import { describe, expect, it } from 'vitest';
import {
  bodySnapshotSchema,
  renderBody,
  renderSubject,
  unknownMergeFields
} from '@/server/email/render';
import { segmentSchema } from '@/server/email/segment';

const vals = {
  first_name: 'Pat <b>',
  business_name: 'Acme & Sons',
  unsubscribe_url: 'https://x.test/u/1'
};

describe('SPEC-6-02 broadcast body and segment', () => {
  it('fills only the whitelisted merge fields and escapes the html part', () => {
    const body = bodySnapshotSchema.parse({
      blocks: [
        { type: 'heading', text: 'Hello {{first_name}}' },
        { type: 'paragraph', text: 'From {{business_name}}\nSecond line' },
        { type: 'button', text: 'Book', url: 'https://acme.test/book' }
      ]
    });
    const r = renderBody(body, vals);
    expect(r.html).toContain('Hello Pat &lt;b&gt;');
    expect(r.html).toContain('Acme &amp; Sons<br>Second line');
    expect(r.text).toContain('Book: https://acme.test/book');
    expect(r.text).toContain('Hello Pat <b>');
  });

  it('flags unknown merge fields so scheduling can refuse them', () => {
    const body = bodySnapshotSchema.parse({
      blocks: [{ type: 'paragraph', text: 'Hi {{last_name}}' }]
    });
    expect(unknownMergeFields(body, 'Deal for {{first_name}} {{coupon}}')).toEqual([
      'coupon',
      'last_name'
    ]);
  });

  it('strips line breaks from the subject', () => {
    expect(renderSubject('Hi {{first_name}}\r\nBcc: x', vals)).not.toMatch(/[\r\n]/);
  });

  it('refuses a non-https button and an empty body', () => {
    expect(
      bodySnapshotSchema.safeParse({
        blocks: [{ type: 'button', text: 'x', url: 'http://a.test' }]
      }).success
    ).toBe(false);
    expect(bodySnapshotSchema.safeParse({ blocks: [] }).success).toBe(false);
  });

  it('the segment is a closed shape: unknown keys and bad ids are refused', () => {
    expect(segmentSchema.safeParse({ tagsAny: ['vip'], sql: 'drop table x' }).success).toBe(false);
    expect(segmentSchema.safeParse({ ownerIn: ['nope'] }).success).toBe(false);
    expect(
      segmentSchema.safeParse({ tagsAll: ['a'], stageIn: ['new'], lastContactBefore: '2026-01-01' })
        .success
    ).toBe(true);
  });
});

describe('SPEC-6-02-A13 guard', () => {
  it('only the broadcast sender calls provider.send from the marketing email code', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = 'src/server/email';
    const hits = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => readFileSync(`${dir}/${f}`, 'utf8').includes('provider.send('));
    // wire.ts sends sign-in mail; templates.ts sends the editor's test email to the signed-in person on
    // the system stream (SPEC-6-05-A8); broadcasts.ts is the only marketing send, and it passes
    // checkOutbound first
    expect(hits.toSorted()).toEqual(['broadcasts.ts', 'templates.ts', 'wire.ts']);
    const test = readFileSync(`${dir}/templates.ts`, 'utf8');
    expect(test.match(/provider\.send\(/g)).toHaveLength(1);
    expect(test).toContain("{ name: 'stream', value: 'system' }");
    expect(test).toContain('const to = await signedInAddress(ctx');
    const src = readFileSync(`${dir}/broadcasts.ts`, 'utf8');
    expect(src.indexOf('checkOutbound(')).toBeGreaterThan(-1);
    expect(src.indexOf('checkOutbound(')).toBeLessThan(
      src.indexOf('provider.send({\n      tenantId: ctx.tenantId,\n      to: r.address')
    );
  });
});
