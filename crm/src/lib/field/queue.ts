// SPEC-6-08 device queue. Notes, photos and sign-offs are saved on the phone first, then uploaded. Each
// item has a device-made id (the clientUuid), so sending the same item twice cannot create two rows.
// Pure logic with a store seam: IndexedDB in the browser, a Map in tests.

export type QueueKind = 'note' | 'photo' | 'signoff';

export type QueueItem = {
  /** The clientUuid sent to the server. */
  id: string;
  kind: QueueKind;
  appointmentId: string;
  createdAt: number;
  attempts: number;
  status: 'waiting' | 'failed';
  error?: string;
  /** note: {body}; photo: {blob, contentType, caption}; signoff: {signerName, statementText, signaturePng?} */
  payload: Record<string, unknown>;
};

export interface QueueStore {
  list(): Promise<QueueItem[]>;
  put(item: QueueItem): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryQueueStore implements QueueStore {
  private items = new Map<string, QueueItem>();
  async list() {
    return [...this.items.values()].toSorted((a, b) => a.createdAt - b.createdAt);
  }
  async put(item: QueueItem) {
    this.items.set(item.id, item);
  }
  async remove(id: string) {
    this.items.delete(id);
  }
  async clear() {
    this.items.clear();
  }
}

/** What the sender tells the queue. `retry` keeps the item; `done` removes it; `rejected` marks it failed. */
export type SendOutcome =
  | { kind: 'done' }
  | { kind: 'retry'; reason: string }
  | { kind: 'rejected'; message: string };

/** Maps an HTTP status to what the queue does next. A repeated item answers 200 with duplicate, so it is done. */
export function outcomeForStatus(status: number, message?: string): SendOutcome {
  if (status >= 200 && status < 300) return { kind: 'done' };
  if (status === 401 || status === 403) return { kind: 'retry', reason: 'access' };
  if (status === 408 || status === 429 || status >= 500) return { kind: 'retry', reason: 'server' };
  return { kind: 'rejected', message: message ?? 'The server could not accept this item.' };
}

export type FlushResult = { sent: number; waiting: number; failed: number };

/**
 * Sends the waiting items oldest first. It stops at the first transient failure (no signal, server busy,
 * signed out) so order is kept and the next foreground or `online` event picks it up. A rejected item is
 * marked failed and the rest continue.
 */
export async function flushQueue(
  store: QueueStore,
  send: (item: QueueItem) => Promise<SendOutcome>,
  isSending = { current: false }
): Promise<FlushResult> {
  if (isSending.current) return summarize(await store.list(), 0);
  isSending.current = true;
  let sent = 0;
  try {
    for (const item of await store.list()) {
      if (item.status === 'failed') continue;
      let outcome: SendOutcome;
      try {
        outcome = await send(item);
      } catch {
        outcome = { kind: 'retry', reason: 'network' };
      }
      if (outcome.kind === 'done') {
        await store.remove(item.id);
        sent += 1;
      } else if (outcome.kind === 'rejected') {
        await store.put({
          ...item,
          status: 'failed',
          error: outcome.message,
          attempts: item.attempts + 1
        });
      } else {
        await store.put({ ...item, attempts: item.attempts + 1 });
        break;
      }
    }
  } finally {
    isSending.current = false;
  }
  return summarize(await store.list(), sent);
}

function summarize(items: QueueItem[], sent: number): FlushResult {
  return {
    sent,
    waiting: items.filter((i) => i.status === 'waiting').length,
    failed: items.filter((i) => i.status === 'failed').length
  };
}

/** Sign-out is blocked while anything is waiting (SPEC-6-08-A9). Failed items are shown but do not block. */
export async function unsentCount(store: QueueStore): Promise<number> {
  return (await store.list()).filter((i) => i.status === 'waiting').length;
}

export const SIGN_OUT_BLOCKED =
  'You have unsent work. Open the app online so it can upload, then sign out.';
export const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

/** The iOS 7-day storage rule: after 3 days of waiting items, tell the person to open the app online. */
export function staleWarning(items: QueueItem[], now: number): boolean {
  return items.some((i) => i.status === 'waiting' && now - i.createdAt > THREE_DAYS_MS);
}
