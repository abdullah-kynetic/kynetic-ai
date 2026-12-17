import type { UploadedFile } from './files';
import { MAX_MULTIPART_BYTES } from './upload-limits';

// SPEC-5-06 section 5. Reads a submit body with a hard byte cap. The declared Content-Length is checked
// first; the stream is then cut at the cap whatever the header said. A body that ends early is
// `incomplete`, and nothing is parsed or stored from it (A5).

export type ReadResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'too_large' | 'incomplete' };

export async function readCappedBody(
  request: Request,
  max: number = MAX_MULTIPART_BYTES
): Promise<ReadResult> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > max) return { ok: false, reason: 'too_large' };
  if (!request.body) return { ok: true, bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: 'incomplete' };
  }
  if (declared && total !== declared) return { ok: false, reason: 'incomplete' };
  return { ok: true, bytes: Buffer.concat(chunks) };
}

/** Parses an already capped body. A malformed or truncated multipart body is `incomplete`. */
export async function parseFormBody(
  bytes: Uint8Array,
  contentType: string
): Promise<FormData | null> {
  try {
    return await new Response(Buffer.from(bytes), {
      headers: { 'content-type': contentType }
    }).formData();
  } catch {
    return null;
  }
}

/** File parts of a form post. An empty file input (no file chosen) sends an empty, unnamed part. */
export async function filesFrom(data: FormData): Promise<UploadedFile[]> {
  const out: UploadedFile[] = [];
  for (const [fieldKey, value] of data.entries()) {
    if (typeof value === 'string') continue;
    if (value.size === 0 && !value.name) continue;
    out.push({ fieldKey, name: value.name, bytes: new Uint8Array(await value.arrayBuffer()) });
  }
  return out;
}
