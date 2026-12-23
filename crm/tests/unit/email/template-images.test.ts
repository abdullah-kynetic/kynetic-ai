import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { FakeStorage } from '@/server/adapters/storage/fake';
import {
  EMAIL_IMAGE_MAX_BYTES,
  emailImageKey,
  emailImageUrl,
  readEmailImage,
  uploadEmailImage
} from '@/server/email/template-images';
import { ValidationError } from '@/server/errors';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const BASE = 'https://portal.example.test';

const png = () =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: '#d9662a' } })
    .png()
    .toBuffer()
    .then((b) => new Uint8Array(b));

async function reason(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);
    return (e as ValidationError).fieldErrors?.image?.[0];
  }
  return 'no_error';
}

describe('SPEC-6-05-A12 email template image upload', () => {
  it('SPEC-6-05-A12 stores a valid png under the tenant prefix and returns an https url', async () => {
    const storage = new FakeStorage();
    const r = await uploadEmailImage(
      storage,
      TENANT_A,
      { name: 'logo.png', type: 'image/png', bytes: await png() },
      BASE
    );
    expect(r.url.startsWith(`${BASE}/api/email-images/${TENANT_A}/`)).toBe(true);
    expect(r.url.startsWith('https://')).toBe(true);
    expect(r.key.startsWith(`${TENANT_A}/email-images/`)).toBe(true);
    expect((await storage.get(r.key))?.contentType).toBe('image/png');
  });

  it('SPEC-6-05-A12 rejects svg, gif and a file whose bytes do not match its type', async () => {
    const s = new FakeStorage();
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(
      await reason(
        uploadEmailImage(s, TENANT_A, { name: 'a.svg', type: 'image/svg+xml', bytes: svg }, BASE)
      )
    ).toBe('unsupported_type');
    const gif = new TextEncoder().encode('GIF89a......');
    expect(
      await reason(
        uploadEmailImage(s, TENANT_A, { name: 'a.gif', type: 'image/gif', bytes: gif }, BASE)
      )
    ).toBe('unsupported_type');
    expect(
      await reason(
        uploadEmailImage(
          s,
          TENANT_A,
          { name: 'a.jpg', type: 'image/jpeg', bytes: await png() },
          BASE
        )
      )
    ).toBe('mime_mismatch');
  });

  it('SPEC-6-05-A12 rejects empty and oversize files', async () => {
    const s = new FakeStorage();
    expect(
      await reason(
        uploadEmailImage(
          s,
          TENANT_A,
          { name: 'a.png', type: 'image/png', bytes: new Uint8Array() },
          BASE
        )
      )
    ).toBe('empty');
    const big = new Uint8Array(EMAIL_IMAGE_MAX_BYTES + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(
      await reason(
        uploadEmailImage(s, TENANT_A, { name: 'a.png', type: 'image/png', bytes: big }, BASE)
      )
    ).toBe('too_big');
  });

  it('SPEC-6-05-A12 reads back only from the owning tenant prefix', async () => {
    const s = new FakeStorage();
    const r = await uploadEmailImage(
      s,
      TENANT_A,
      { name: 'x.png', type: 'image/png', bytes: await png() },
      BASE
    );
    const file = r.key.split('/').pop()!;
    expect(await readEmailImage(s, TENANT_A, file)).not.toBeNull();
    expect(await readEmailImage(s, TENANT_B, file)).toBeNull();
    expect(await readEmailImage(s, TENANT_A, '../x.png')).toBeNull();
    expect(await readEmailImage(s, TENANT_A, 'nonsense')).toBeNull();
  });

  it('SPEC-6-05-A12 key and url helpers agree', () => {
    const file = '33333333-3333-4333-8333-333333333333.png';
    expect(emailImageKey(TENANT_A, file)).toBe(`${TENANT_A}/email-images/${file}`);
    expect(emailImageUrl(`${BASE}/`, TENANT_A, file)).toBe(
      `${BASE}/api/email-images/${TENANT_A}/${file}`
    );
  });
});
