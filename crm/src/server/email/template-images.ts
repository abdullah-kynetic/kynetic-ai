import { randomUUID } from 'node:crypto';
import type { StorageAdapter } from '../adapters/storage';
import { keyBelongsToTenant, tenantKey } from '../adapters/storage/tenant-keys';
import { ValidationError } from '../errors';
import { sniffPhotoType, stripPhotoMetadata, type PhotoType } from '../field/exif';

// SPEC-6-05-A12: images for email template blocks. PNG, JPEG or WebP only (no SVG, no GIF), checked
// against the real bytes, 2 MB cap, metadata stripped. Stored under `<tenant>/email-images/` and served
// by a public route because a mail client has to fetch them. Storage is the stub in test and when
// object storage is not configured the upload fails with a config error; nothing is sent anywhere.

export const EMAIL_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const EXT: Record<PhotoType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};
const MIME_BY_EXT: Record<string, PhotoType> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};
const FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i;

const fail = (reason: string): never => {
  throw new ValidationError({ image: [reason] });
};

export const emailImageKey = (tenantId: string, file: string) =>
  tenantKey(tenantId, 'email-images', file);

export const emailImageUrl = (baseUrl: string, tenantId: string, file: string) =>
  `${baseUrl.replace(/\/+$/, '')}/api/email-images/${tenantId}/${file}`;

export async function uploadEmailImage(
  storage: StorageAdapter,
  tenantId: string,
  file: { name: string; type: string; bytes: Uint8Array },
  baseUrl: string
): Promise<{ key: string; url: string; contentType: PhotoType }> {
  if (file.bytes.byteLength === 0) fail('empty');
  if (file.bytes.byteLength > EMAIL_IMAGE_MAX_BYTES) fail('too_big');
  const sniffed = sniffPhotoType(file.bytes);
  if (!sniffed) fail('unsupported_type');
  if (file.type !== sniffed) fail('mime_mismatch');
  const type = sniffed as PhotoType;
  const name = `${randomUUID()}.${EXT[type]}`;
  const key = emailImageKey(tenantId, name);
  await storage.put(key, stripPhotoMetadata(file.bytes, type), {
    contentType: type
  });
  return {
    key,
    url: emailImageUrl(baseUrl, tenantId, name),
    contentType: type
  };
}

/** For the public route. Null for anything that is not an uploaded image of that tenant. */
export async function readEmailImage(
  storage: StorageAdapter,
  tenantId: string,
  file: string
): Promise<{ body: Uint8Array; contentType: PhotoType } | null> {
  if (!FILE.test(file)) return null;
  let key: string;
  try {
    key = emailImageKey(tenantId, file.toLowerCase());
  } catch {
    return null;
  }
  if (!keyBelongsToTenant(tenantId, key)) return null;
  const obj = await storage.get(key);
  if (!obj) return null;
  const contentType = MIME_BY_EXT[file.split('.').pop()!.toLowerCase()]!;
  return { body: obj.body, contentType };
}
