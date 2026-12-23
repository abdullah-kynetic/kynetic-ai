import { describe, expect, it } from 'vitest';
import { describeMedia } from '@/server/inbox/media';
import { envSchema } from '@/server/env';

describe('MMS viewing (stub)', () => {
  it('SPEC-S3-07-A1 bad shapes become Attachment tiles', () => {
    expect(describeMedia([null, 5, {}, { contentType: 7 }]).map((t) => t.label)).toEqual([
      'Attachment',
      'Attachment',
      'Attachment',
      'Attachment'
    ]);
  });
  it('SPEC-S3-07-A2 labels by kind and numbers pictures only', () => {
    const t = describeMedia([
      { contentType: 'image/jpeg' },
      { contentType: 'video/mp4' },
      { contentType: 'IMAGE/PNG' },
      { contentType: 'audio/amr' }
    ]);
    expect(t.map((x) => x.label)).toEqual(['Picture 1 of 2', 'Video', 'Picture 2 of 2', 'Audio']);
    expect(describeMedia([{ contentType: 'image/gif' }])[0].label).toBe('Picture');
  });
  it('SPEC-S3-07-A3 never exposes the provider address', () => {
    const out = JSON.stringify(
      describeMedia([
        {
          providerUrl: 'https://api.example.com/m/1',
          contentType: 'image/png'
        }
      ])
    );
    expect(out).not.toContain('example.com');
  });
  it('SPEC-S3-07-A4 empty or null media gives no tiles', () => {
    expect(describeMedia(null)).toEqual([]);
    expect(describeMedia([])).toEqual([]);
    expect(describeMedia({})).toEqual([]);
  });
  it('SPEC-S3-07-A5 flag defaults off', () => {
    expect(envSchema.shape.MMS_VIEW_ENABLED.parse(undefined)).toBe(false);
  });
});
