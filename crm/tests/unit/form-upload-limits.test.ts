import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkUploads, type UploadedFile } from '@/server/forms/files';
import { filesFrom, parseFormBody, readCappedBody } from '@/server/forms/multipart';
import {
  detectFileType,
  extensionMatches,
  MAX_FILE_BYTES,
  MAX_FILES_PER_SUBMISSION,
  MAX_MULTIPART_BYTES,
  MAX_SUBMISSION_FILE_BYTES,
  sanitizeFileName
} from '@/server/forms/upload-limits';
import { formDefinitionSchema } from '@/server/forms/definition';

// KOS-201. Offline tests for upload limits, type detection, capped body reading and the pure file
// checks. Synthetic bytes only. Any network call fails the test.

let fetchCalls: unknown[] = [];
beforeEach(() => {
  fetchCalls = [];
  vi.stubGlobal('fetch', (...args: unknown[]) => {
    fetchCalls.push(args);
    throw new Error('network call attempted in an offline test');
  });
});
afterEach(() => {
  expect(fetchCalls).toEqual([]);
  vi.unstubAllGlobals();
});

const MB = 1024 * 1024;
const bytes = (head: number[], size: number) => {
  const b = new Uint8Array(size);
  b.set(head);
  return b;
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (size = 64) => bytes(PNG, size);
const jpeg = (size = 64) => bytes([0xff, 0xd8, 0xff, 0xe0], size);
const ascii = (s: string, size = 64) =>
  bytes([...Buffer.from(s, 'latin1')], Math.max(size, s.length));
const webp = () => {
  const b = new Uint8Array(32);
  b.set(Buffer.from('RIFF', 'latin1'), 0);
  b.set(Buffer.from('WEBP', 'latin1'), 8);
  return b;
};
const heic = (brand = 'heic') => {
  const b = new Uint8Array(32);
  b.set(Buffer.from('ftyp', 'latin1'), 4);
  b.set(Buffer.from(brand, 'latin1'), 8);
  return b;
};
const pdf = () => ascii('%PDF-1.7\n%%EOF\n');

const definition = formDefinitionSchema.parse({
  fields: [
    {
      key: 'name',
      type: 'text',
      label: 'Name',
      required: true,
      mapsTo: 'firstName'
    },
    {
      key: 'phone',
      type: 'phone',
      label: 'Phone',
      required: true,
      mapsTo: 'phone'
    },
    { key: 'photos', type: 'file', label: 'Photos' },
    { key: 'plan', type: 'file', label: 'Plan', allowPdf: true, maxFiles: 1 },
    { key: 'two', type: 'file', label: 'Two', maxFiles: 2 }
  ],
  logic: [],
  consent: { blocks: [] },
  antispam: { minFillSeconds: 3, challenge: 'off' }
});
const f = (fieldKey: string, name: string, b: Uint8Array): UploadedFile => ({
  fieldKey,
  name,
  bytes: b
});
const check = (files: UploadedFile[]) => checkUploads(definition, files, {});

describe('upload-limits: constants', () => {
  it('pins the documented limits', () => {
    expect(MAX_FILES_PER_SUBMISSION).toBe(5);
    expect(MAX_FILE_BYTES).toBe(10 * MB);
    expect(MAX_SUBMISSION_FILE_BYTES).toBe(25 * MB);
    expect(MAX_MULTIPART_BYTES).toBe(25 * MB + 256 * 1024);
  });
});

describe('upload-limits: detectFileType by magic bytes', () => {
  it.each([
    ['jpeg', jpeg(), 'image/jpeg'],
    ['png', png(), 'image/png'],
    ['webp', webp(), 'image/webp'],
    ['heic', heic('heic'), 'image/heic'],
    ['heif brand mif1', heic('mif1'), 'image/heic'],
    ['pdf', pdf(), 'application/pdf']
  ])('accepts %s', (_n, b, type) => expect(detectFileType(b)).toBe(type));

  it.each([
    ['html', ascii('<html>')],
    ['svg', ascii('<svg xmlns=')],
    ['zip', bytes([0x50, 0x4b, 0x03, 0x04], 16)],
    ['exe', bytes([0x4d, 0x5a], 16)],
    ['empty', new Uint8Array()],
    ['one byte', bytes([0xff], 1)],
    ['truncated png header', bytes(PNG.slice(0, 7), 7)],
    ['ftyp with unknown brand', heic('mp42')],
    [
      'RIFF but not WEBP',
      (() => {
        const b = webp();
        b.set(Buffer.from('WAVE', 'latin1'), 8);
        return b;
      })()
    ],
    ['pdf marker not at start', ascii(' %PDF-1.7')]
  ])('rejects %s', (_n, b) => expect(detectFileType(b)).toBeNull());
});

describe('upload-limits: extensionMatches and sanitizeFileName', () => {
  it('allows no extension, a matching one, and jpeg/jpg or heic/heif aliases, case-insensitively', () => {
    expect(extensionMatches('photo', 'image/jpeg')).toBe(true);
    expect(extensionMatches('a.JPG', 'image/jpeg')).toBe(true);
    expect(extensionMatches('a.jpeg', 'image/jpeg')).toBe(true);
    expect(extensionMatches('a.heif', 'image/heic')).toBe(true);
    expect(extensionMatches('trailingdot.', 'image/png')).toBe(true);
    expect(extensionMatches('.png', 'application/pdf')).toBe(true);
  });
  it('refuses an extension that names another or unknown type', () => {
    expect(extensionMatches('a.pdf', 'image/png')).toBe(false);
    expect(extensionMatches('a.exe', 'image/png')).toBe(false);
    expect(extensionMatches('a.svg', 'image/png')).toBe(false);
    expect(extensionMatches('C:\\x\\a.png.exe', 'image/png')).toBe(false);
  });
  it('sanitizes names for display only', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('C:\\Users\\x\\pic.png')).toBe('pic.png');
    expect(sanitizeFileName('a\u0000b\u001f.png')).toBe('ab.png');
    expect(sanitizeFileName('   ')).toBe('file');
    expect(sanitizeFileName('dir/')).toBe('file');
    expect(sanitizeFileName('x'.repeat(500)).length).toBe(120);
  });
});

describe('checkUploads: size boundaries', () => {
  it('accepts a file of exactly 10 MB and refuses one byte more', () => {
    expect(check([f('photos', 'a.png', png(MAX_FILE_BYTES))]).errors).toEqual({});
    const over = check([f('photos', 'a.png', png(MAX_FILE_BYTES + 1))]);
    expect(over.errors.photos).toEqual(['file_too_large']);
    expect(over.checked).toHaveLength(0);
  });
  it('refuses a zero-byte file with file_empty', () => {
    expect(check([f('photos', 'a.png', new Uint8Array())]).errors.photos).toEqual(['file_empty']);
  });
  it('accepts a single 1-byte file only if its bytes are a known type (a lone PNG byte is blocked)', () => {
    expect(check([f('photos', 'a.png', bytes([0x89], 1))]).errors.photos).toEqual([
      'file_type_blocked'
    ]);
  });
  it('accepts exactly 5 files and refuses a 6th', () => {
    const five = Array.from({ length: 5 }, (_, i) => f('photos', `${i}.png`, png()));
    expect(check(five).errors).toEqual({});
    const six = check([...five, f('photos', '6.png', png())]);
    expect(six.errors._files).toEqual(['too_many_files']);
    expect(six.errors.photos).toEqual(['too_many_files']);
  });
  it('accepts exactly 25 MB across files and refuses anything over (smallest valid file is 8 bytes)', () => {
    const ok = check([
      f('photos', 'a.png', png(10 * MB)),
      f('photos', 'b.png', png(10 * MB)),
      f('photos', 'c.png', png(5 * MB))
    ]);
    expect(ok.errors).toEqual({});
    const over = check([
      f('photos', 'a.png', png(10 * MB)),
      f('photos', 'b.png', png(10 * MB)),
      f('photos', 'c.png', png(5 * MB)),
      f('photos', 'd.png', png(8))
    ]);
    expect(over.errors._files).toEqual(['files_too_large']);
  });
  it('a form may lower the per-field cap: maxFiles 1 refuses 2, maxFiles 2 accepts 2 and refuses 3', () => {
    expect(check([f('plan', 'a.pdf', pdf()), f('plan', 'b.pdf', pdf())]).errors.plan).toEqual([
      'too_many_files'
    ]);
    expect(check([f('two', 'a.png', png()), f('two', 'b.png', png())]).errors).toEqual({});
    expect(
      check([f('two', 'a.png', png()), f('two', 'b.png', png()), f('two', 'c.png', png())]).errors
        .two
    ).toEqual(['too_many_files']);
  });
});

describe('checkUploads: type rules', () => {
  it('stores allowed images, and PDF only where the field allows it', () => {
    expect(check([f('photos', 'a.pdf', pdf())]).errors.photos).toEqual(['file_type_blocked']);
    const ok = check([f('plan', 'a.pdf', pdf())]);
    expect(ok.errors).toEqual({});
    expect(ok.checked[0]?.type).toBe('application/pdf');
    expect(ok.checked[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('refuses html named .jpg, svg, a PNG named .pdf, and a double extension', () => {
    expect(check([f('photos', 'a.jpg', ascii('<html><script>'))]).errors.photos).toEqual([
      'file_type_blocked'
    ]);
    expect(check([f('photos', 'a.svg', ascii('<svg xmlns='))]).errors.photos).toEqual([
      'file_type_blocked'
    ]);
    expect(check([f('photos', 'a.pdf', png())]).errors.photos).toEqual(['file_type_blocked']);
    expect(check([f('photos', 'a.png.exe', png())]).errors.photos).toEqual(['file_type_blocked']);
  });
  it('refuses a file under an unknown or non-file field and a hidden field', () => {
    expect(check([f('nope', 'a.png', png())]).errors.nope).toEqual(['unknown_field']);
    expect(check([f('name', 'a.png', png())]).errors.name).toEqual(['unknown_field']);
  });
});

describe('multipart: readCappedBody', () => {
  const stream = (chunks: Uint8Array[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const ch of chunks) c.enqueue(ch);
        c.close();
      }
    });
  const req = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Request('http://localhost/x', {
      method: 'POST',
      body,
      headers,
      duplex: 'half'
    } as RequestInit);

  it('reads a body at exactly the cap and refuses one byte more', async () => {
    const at = await readCappedBody(req(new Uint8Array(100)), 100);
    expect(at.ok && at.bytes.byteLength).toBe(100);
    const over = await readCappedBody(req(new Uint8Array(101)), 100);
    expect(over).toEqual({ ok: false, reason: 'too_large' });
  });
  it('refuses on a declared content-length above the cap before reading', async () => {
    const r = await readCappedBody(req('x', { 'content-length': '1000' }), 100);
    expect(r).toEqual({ ok: false, reason: 'too_large' });
  });
  it('cuts a streamed body at the cap whatever the header said (header lies low)', async () => {
    const r = await readCappedBody(
      req(stream([new Uint8Array(60), new Uint8Array(60)]), {
        'content-length': '10'
      }),
      100
    );
    expect(r).toEqual({ ok: false, reason: 'too_large' });
  });
  it('marks a body shorter than its declared length as incomplete', async () => {
    const r = await readCappedBody(req(new Uint8Array(10), { 'content-length': '50' }), 100);
    expect(r).toEqual({ ok: false, reason: 'incomplete' });
  });
  it('marks a stream that errors as incomplete', async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(5));
        c.error(new Error('connection reset'));
      }
    });
    expect(await readCappedBody(req(broken), 100)).toEqual({
      ok: false,
      reason: 'incomplete'
    });
  });
  it('returns empty bytes for a request with no body', async () => {
    const r = await readCappedBody(new Request('http://localhost/x', { method: 'POST' }), 100);
    expect(r.ok && r.bytes.byteLength).toBe(0);
  });
});

describe('multipart: parseFormBody and filesFrom', () => {
  it('parses a good multipart body and extracts file parts under their field keys', async () => {
    const fd = new FormData();
    fd.set('payload', '{}');
    fd.append('photos', new Blob([png(10)], { type: 'image/png' }), 'a.png');
    fd.append('photos', new Blob([png(12)], { type: 'image/png' }), 'b.png');
    const res = new Response(fd);
    const ct = res.headers.get('content-type')!;
    const body = new Uint8Array(await res.arrayBuffer());
    const data = await parseFormBody(body, ct);
    expect(data?.get('payload')).toBe('{}');
    data!.delete('payload');
    const files = await filesFrom(data!);
    expect(files.map((x) => [x.fieldKey, x.name, x.bytes.byteLength])).toEqual([
      ['photos', 'a.png', 10],
      ['photos', 'b.png', 12]
    ]);
  });
  it('returns null for a truncated multipart body and for a wrong content type', async () => {
    const fd = new FormData();
    fd.set('payload', '{}');
    fd.append('photos', new Blob([png(500)]), 'a.png');
    const res = new Response(fd);
    const ct = res.headers.get('content-type')!;
    const whole = new Uint8Array(await res.arrayBuffer());
    expect(await parseFormBody(whole.subarray(0, whole.length - 40), ct)).toBeNull();
    expect(await parseFormBody(whole, 'multipart/form-data')).toBeNull();
    expect(
      await parseFormBody(new Uint8Array([1, 2, 3]), 'multipart/form-data; boundary=zzz')
    ).toBeNull();
  });
  it('skips an empty unnamed file part (no file chosen) but keeps an empty named one', async () => {
    const fd = new FormData();
    fd.append('photos', new Blob([]), '');
    fd.append('photos', new Blob([]), 'empty.png');
    const files = await filesFrom(fd);
    expect(files.map((x) => x.name)).toEqual(['empty.png']);
  });
});
