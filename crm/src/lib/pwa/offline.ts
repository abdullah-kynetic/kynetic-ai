// SPEC-6-07 device cache rules. Pure and client-safe: no server imports, no browser globals at load time.
// The cache lives on the phone, so it holds the least that does the job and expires after 24 hours.

export const OFFLINE_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_CONVERSATIONS = 30;
export const MAX_MESSAGES_PER_CONVERSATION = 20;

export type VisitSummary = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  customerName: string;
  service: string | null;
  address: string;
  phoneLast4: string | null;
  contactId: string | null;
};
export type TodayPayload = { date: string; timezone: string; visits: VisitSummary[] };

export type ConversationSummary = {
  id: string;
  customerName: string;
  phoneLast4: string | null;
  lastActivityAt: string;
  messages: { direction: 'inbound' | 'outbound'; body: string; at: string }[];
};
export type ConversationsPayload = { conversations: ConversationSummary[] };

export type OfflineRecord<T> = { fetchedAt: number; expiresAt: number; payload: T };
export type StoreName = 'today' | 'conversations';

/** The cache key never mixes people: a second user on the same phone gets a different key. */
export function cacheKey(userId: string, tenantId: string): string {
  return `${userId}:${tenantId}`;
}

export function makeRecord<T>(payload: T, now: number): OfflineRecord<T> {
  return { fetchedAt: now, expiresAt: now + OFFLINE_TTL_MS, payload };
}

/** A record older than 24 hours is never shown (SPEC-6-07-A4). */
export function isFresh(record: OfflineRecord<unknown> | undefined | null, now: number): boolean {
  return Boolean(record) && now < record!.expiresAt && now >= record!.fetchedAt - 5 * 60 * 1000;
}

export function lastFour(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
}

/** "Maria Lopez" becomes "Maria L." so a lost phone shows a first name and an initial only. */
export function shortName(
  first: string | null | undefined,
  last: string | null | undefined
): string {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (!f && !l) return 'Customer';
  return l ? `${f || l} ${f ? `${l[0]!.toUpperCase()}.` : ''}`.trim() : f;
}

export function trimConversations(input: ConversationsPayload): ConversationsPayload {
  return {
    conversations: input.conversations.slice(0, MAX_CONVERSATIONS).map((c) => ({
      ...c,
      messages: c.messages.slice(-MAX_MESSAGES_PER_CONVERSATION)
    }))
  };
}

/** Storage seam: IndexedDB in the browser, a Map in tests. */
export interface OfflineStore {
  get<T>(name: StoreName, key: string): Promise<OfflineRecord<T> | undefined>;
  put<T>(name: StoreName, key: string, record: OfflineRecord<T>): Promise<void>;
  clearAll(): Promise<void>;
}

export class MemoryOfflineStore implements OfflineStore {
  private data = new Map<string, OfflineRecord<unknown>>();
  async get<T>(name: StoreName, key: string) {
    return this.data.get(`${name}|${key}`) as OfflineRecord<T> | undefined;
  }
  async put<T>(name: StoreName, key: string, record: OfflineRecord<T>) {
    this.data.set(`${name}|${key}`, record);
  }
  async clearAll() {
    this.data.clear();
  }
  get size() {
    return this.data.size;
  }
}

export type ReadResult<T> =
  | { source: 'network'; payload: T; fetchedAt: number }
  | { source: 'cache'; payload: T; fetchedAt: number }
  | { source: 'none'; reason: 'offline_no_copy' | 'expired' | 'forbidden' | 'error' };

/**
 * Network first. A good answer is saved and returned. When the network fails the saved copy is used only
 * if it is under 24 hours old. A 403 (suspended tenant, signed out, wrong role) clears the saved copy and
 * shows nothing, so stale data is never shown after access ends.
 */
export async function readThrough<T>(opts: {
  store: OfflineStore;
  name: StoreName;
  key: string;
  now: () => number;
  fetchFresh: () => Promise<{ status: number; json: () => Promise<T> }>;
}): Promise<ReadResult<T>> {
  const { store, name, key, now, fetchFresh } = opts;
  try {
    const res = await fetchFresh();
    if (res.status === 401 || res.status === 403) {
      await store.clearAll();
      return { source: 'none', reason: 'forbidden' };
    }
    if (res.status >= 200 && res.status < 300) {
      const payload = await res.json();
      const record = makeRecord(payload, now());
      await store.put(name, key, record);
      return { source: 'network', payload, fetchedAt: record.fetchedAt };
    }
  } catch {
    // Offline or the request failed: fall through to the saved copy.
  }
  const saved = await store.get<T>(name, key);
  if (!saved) return { source: 'none', reason: 'offline_no_copy' };
  if (!isFresh(saved, now())) return { source: 'none', reason: 'expired' };
  return { source: 'cache', payload: saved.payload, fetchedAt: saved.fetchedAt };
}

const DB_NAME = 'kynetic-offline';
const DB_VERSION = 1;

export function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['today', 'conversations', 'field_queue']) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function wrap<R>(req: IDBRequest<R>): Promise<R> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class IndexedDbOfflineStore implements OfflineStore {
  async get<T>(name: StoreName, key: string) {
    const db = await openDb();
    const out = await wrap(db.transaction(name).objectStore(name).get(key));
    db.close();
    return out as OfflineRecord<T> | undefined;
  }
  async put<T>(name: StoreName, key: string, record: OfflineRecord<T>) {
    const db = await openDb();
    await wrap(db.transaction(name, 'readwrite').objectStore(name).put(record, key));
    db.close();
  }
  /** Clears the read caches only. The field upload queue is cleared by its own purge once it is empty. */
  async clearAll() {
    const db = await openDb();
    for (const s of ['today', 'conversations'] as const) {
      await wrap(db.transaction(s, 'readwrite').objectStore(s).clear());
    }
    db.close();
  }
}
