'use client';
import { openDb, wrap } from '../pwa/offline';
import type { QueueItem, QueueStore, SendOutcome } from './queue';
import { outcomeForStatus } from './queue';

// Browser pieces of the field queue: IndexedDB store, the sender, and image resize.

const STORE = 'field_queue';

export class IndexedDbQueueStore implements QueueStore {
  async list() {
    const db = await openDb();
    const items = (await wrap(db.transaction(STORE).objectStore(STORE).getAll())) as QueueItem[];
    db.close();
    return items.toSorted((a, b) => a.createdAt - b.createdAt);
  }
  async put(item: QueueItem) {
    const db = await openDb();
    await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).put(item, item.id));
    db.close();
  }
  async remove(id: string) {
    const db = await openDb();
    await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id));
    db.close();
  }
  async clear() {
    const db = await openDb();
    await wrap(db.transaction(STORE, 'readwrite').objectStore(STORE).clear());
    db.close();
  }
}

async function readMessage(res: Response): Promise<string | undefined> {
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    return json.error?.message;
  } catch {
    return undefined;
  }
}

/** Sends one queued item to its field route. A thrown fetch (no signal) is handled by flushQueue. */
export async function sendQueueItem(item: QueueItem): Promise<SendOutcome> {
  let res: Response;
  if (item.kind === 'note') {
    res = await fetch('/api/field/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appointmentId: item.appointmentId,
        body: item.payload.body,
        clientUuid: item.id,
        deviceCreatedAt: new Date(item.createdAt).toISOString()
      })
    });
  } else if (item.kind === 'photo') {
    const q = new URLSearchParams({
      appointmentId: item.appointmentId,
      clientUuid: item.id,
      takenAt: new Date(item.createdAt).toISOString()
    });
    if (item.payload.caption) q.set('caption', String(item.payload.caption));
    res = await fetch(`/api/field/photos?${q}`, {
      method: 'POST',
      headers: { 'Content-Type': String(item.payload.contentType) },
      body: item.payload.blob as Blob
    });
  } else {
    res = await fetch('/api/field/signoffs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appointmentId: item.appointmentId,
        signerName: item.payload.signerName,
        statementText: item.payload.statementText,
        ...(item.payload.signaturePng ? { signaturePng: item.payload.signaturePng } : {}),
        clientUuid: item.id,
        deviceCreatedAt: new Date(item.createdAt).toISOString()
      })
    });
  }
  return outcomeForStatus(res.status, res.ok ? undefined : await readMessage(res));
}

/** Shrinks a photo to 2048 px on the long edge as JPEG. Drawing to a canvas also drops EXIF and GPS. */
export async function resizePhoto(
  file: Blob,
  maxEdge = 2048
): Promise<{ blob: Blob; contentType: string }> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    if (blob) return { blob, contentType: 'image/jpeg' };
  } catch {
    // Fall through to the original; the server strips metadata again and checks the type.
  }
  return { blob: file, contentType: file.type || 'image/jpeg' };
}
