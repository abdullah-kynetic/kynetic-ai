// SPEC-5-06 section 3. Limits for files a visitor attaches to a form. A form definition may only lower
// them (a file field's maxFiles). Types are decided by the first bytes of the file, never by the name
// or the type the browser claims.

export const MAX_FILES_PER_SUBMISSION = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_SUBMISSION_FILE_BYTES = 25 * 1024 * 1024;
/** Above this share of the tenant cap the owner is told; at the cap uploads are refused. */
export const STORAGE_WARN_RATIO = 0.8;
/** Files never attached to a submission are removed after this long. */
export const ORPHAN_AFTER_MS = 60 * 60 * 1000;
/** The multipart body of one submission: every file at its limit plus room for the text fields. */
export const MAX_MULTIPART_BYTES = MAX_SUBMISSION_FILE_BYTES + 256 * 1024;

export const FILE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf'
] as const;
export type FileType = (typeof FILE_TYPES)[number];

export const EXTENSION_FOR: Record<FileType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf'
};

const TYPE_FOR_EXTENSION: Record<string, FileType> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heic',
  pdf: 'application/pdf'
};

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

const startsWith = (b: Uint8Array, sig: number[], at = 0) =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) =>
  b.length >= to ? Buffer.from(b.subarray(from, to)).toString('latin1') : '';

/** The allowed type the bytes start with, or null for anything else (html, svg, zip, exe, office). */
export function detectFileType(bytes: Uint8Array): FileType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 4, 8) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 12))) return 'image/heic';
  if (ascii(bytes, 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * Checks the name's extension against the detected type. No extension is fine (some phones send
 * none); an extension that names another type, or a type we never take, is a mismatch.
 */
export function extensionMatches(name: string, detected: FileType): boolean {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return true;
  const ext = base.slice(dot + 1).toLowerCase();
  return TYPE_FOR_EXTENSION[ext] === detected;
}

/** Display only: no path, no control characters, at most 120 characters. Never used in a key. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean || 'file').slice(0, 120);
}
