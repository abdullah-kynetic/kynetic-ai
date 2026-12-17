import { describe, expect, it } from 'vitest';
import { hasExif, sniffPhotoType, stripPhotoMetadata } from '../../src/server/field/exif';

// A tiny JPEG: SOI, an APP1 Exif segment carrying a GPS tag, then a scan marker and data.
function jpegWithExif(): Uint8Array {
  const exif = Buffer.from('Exif\0\0GPSLatitude', 'latin1');
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif]);
  const app0 = Buffer.from([0xff, 0xe0, 0, 4, 0x4a, 0x46]);
  const sos = Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, sos]));
}

describe('SPEC-6-08-A8 EXIF stripping', () => {
  it('SPEC-6-08-A8: a JPEG loses its Exif and GPS segment but keeps image data', () => {
    const before = jpegWithExif();
    expect(hasExif(before)).toBe(true);
    const after = stripPhotoMetadata(before, 'image/jpeg');
    expect(hasExif(after)).toBe(false);
    expect(sniffPhotoType(after)).toBe('image/jpeg');
    expect(Buffer.from(after).includes(Buffer.from([0xff, 0xda]))).toBe(true);
    expect(Buffer.from(after).includes(Buffer.from([0xff, 0xe0]))).toBe(true);
  });
  it('SPEC-6-08-A8: a PNG loses its eXIf chunk', () => {
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
    };
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', Buffer.alloc(13)),
      chunk('eXIf', Buffer.from('GPS data')),
      chunk('IEND', Buffer.alloc(0))
    ]);
    const out = stripPhotoMetadata(new Uint8Array(png), 'image/png');
    expect(hasExif(out)).toBe(false);
    expect(Buffer.from(out).includes(Buffer.from('IEND'))).toBe(true);
  });
  it('recognises only jpeg, png and webp by content', () => {
    expect(sniffPhotoType(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]))).toBeNull();
  });
});
