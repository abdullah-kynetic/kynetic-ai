// SPEC-6-08-A8. Removes location and camera metadata before a photo is stored. The phone strips GPS
// by resizing, and the server strips again so a client that skipped it cannot leak a location.
// JPEG: drop APP1 (Exif, XMP) and APP13 segments. PNG: drop eXIf, tEXt, iTXt, zTXt chunks.
// WebP: drop EXIF and XMP chunks and clear their header flags. Anything else is refused by the caller.

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

export function sniffPhotoType(b: Uint8Array): PhotoType | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return 'image/png';
  if (
    b.length > 12 &&
    String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...b.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

function stripJpeg(b: Uint8Array): Uint8Array {
  let i = 2;
  const chunks: Uint8Array[] = [];
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) break;
    const marker = b[i + 1]!;
    if (marker === 0xda) break; // start of scan: the rest is image data
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    const end = i + 2 + len;
    if (len < 2 || end > b.length) break;
    if (marker !== 0xe1 && marker !== 0xed) chunks.push(b.subarray(i, end));
    i = end;
  }
  const rest = b.subarray(i);
  const parts = [Uint8Array.from([0xff, 0xd8]), ...chunks, rest];
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const result = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    result.set(p, o);
    o += p.length;
  }
  return result;
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);

function stripPng(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (end > b.length) {
      parts.push(b.subarray(i));
      return concat(parts);
    }
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end));
    i = end;
  }
  return concat(parts);
}

function stripWebp(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(i, i + 4));
    const len = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24)) >>> 0;
    const end = i + 8 + len + (len % 2);
    const chunk = b.slice(i, Math.min(end, b.length));
    if (type === 'EXIF' || type === 'XMP ') {
      i = end;
      continue;
    }
    if (type === 'VP8X' && chunk.length > 8) {
      chunk[8] = chunk[8]! & ~(0x08 | 0x04); // EXIF and XMP flags
    }
    parts.push(chunk);
    i = end;
  }
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  const size = out.length - 8;
  out[4] = size & 0xff;
  out[5] = (size >> 8) & 0xff;
  out[6] = (size >> 16) & 0xff;
  out[7] = (size >>> 24) & 0xff;
  return out;
}

export function stripPhotoMetadata(bytes: Uint8Array, type: PhotoType): Uint8Array {
  if (type === 'image/jpeg') return stripJpeg(bytes);
  if (type === 'image/png') return stripPng(bytes);
  return stripWebp(bytes);
}

/** True when the bytes still contain an Exif or GPS marker. Used by tests. */
export function hasExif(bytes: Uint8Array): boolean {
  const text = Buffer.from(bytes).toString('latin1');
  return text.includes('Exif\0\0') || text.includes('eXIf') || text.includes('GPS');
}
