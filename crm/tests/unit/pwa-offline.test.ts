import { describe, expect, it } from 'vitest';
import {
  cacheKey,
  isFresh,
  makeRecord,
  MemoryOfflineStore,
  OFFLINE_TTL_MS,
  readThrough,
  shortName,
  trimConversations,
  lastFour,
  type TodayPayload
} from '../../src/lib/pwa/offline';

const today: TodayPayload = { date: '2026-12-16', timezone: 'UTC', visits: [] };
const ok = (payload: unknown) => async () => ({ status: 200, json: async () => payload as never });

describe('SPEC-6-07 device cache', () => {
  it('SPEC-6-07-A4: a record older than 24 hours is not fresh and is not shown offline', async () => {
    const store = new MemoryOfflineStore();
    const t0 = 1_000_000_000_000;
    await store.put('today', 'u:t', makeRecord(today, t0));
    expect(isFresh(makeRecord(today, t0), t0 + OFFLINE_TTL_MS - 1)).toBe(true);
    expect(isFresh(makeRecord(today, t0), t0 + OFFLINE_TTL_MS)).toBe(false);
    const offline = async () => {
      throw new Error('offline');
    };
    const fresh = await readThrough<TodayPayload>({
      store,
      name: 'today',
      key: 'u:t',
      now: () => t0 + 1000,
      fetchFresh: offline
    });
    expect(fresh.source).toBe('cache');
    const old = await readThrough<TodayPayload>({
      store,
      name: 'today',
      key: 'u:t',
      now: () => t0 + OFFLINE_TTL_MS + 1,
      fetchFresh: offline
    });
    expect(old).toEqual({ source: 'none', reason: 'expired' });
  });

  it('SPEC-6-07-A2: an online read is saved, then served from the saved copy when the network is gone', async () => {
    const store = new MemoryOfflineStore();
    const now = () => 5_000;
    const online = await readThrough<TodayPayload>({
      store,
      name: 'today',
      key: 'u:t',
      now,
      fetchFresh: ok(today)
    });
    expect(online.source).toBe('network');
    const offline = await readThrough<TodayPayload>({
      store,
      name: 'today',
      key: 'u:t',
      now,
      fetchFresh: async () => {
        throw new TypeError('Failed to fetch');
      }
    });
    expect(offline).toMatchObject({ source: 'cache', payload: today });
  });

  it('SPEC-6-07-A3: keys include the user, so a second user never sees the first user data; a 403 clears the cache', async () => {
    const store = new MemoryOfflineStore();
    const now = () => 5_000;
    await readThrough({
      store,
      name: 'today',
      key: cacheKey('u1', 't1'),
      now,
      fetchFresh: ok(today)
    });
    const second = await readThrough({
      store,
      name: 'today',
      key: cacheKey('u2', 't1'),
      now,
      fetchFresh: async () => {
        throw new Error('offline');
      }
    });
    expect(second.source).toBe('none');
    const denied = await readThrough({
      store,
      name: 'today',
      key: cacheKey('u1', 't1'),
      now,
      fetchFresh: async () => ({ status: 403, json: async () => ({}) })
    });
    expect(denied).toEqual({ source: 'none', reason: 'forbidden' });
    expect(store.size).toBe(0);
  });

  it('minimises what is kept on the phone', () => {
    expect(shortName('Maria', 'Lopez')).toBe('Maria L.');
    expect(shortName('', '')).toBe('Customer');
    expect(lastFour('+1 (555) 555-0142')).toBe('0142');
    const many = {
      conversations: Array.from({ length: 40 }, (_, i) => ({
        id: String(i),
        customerName: 'A B.',
        phoneLast4: null,
        lastActivityAt: '2026-12-16T00:00:00Z',
        messages: Array.from({ length: 50 }, (_, j) => ({
          direction: 'inbound' as const,
          body: String(j),
          at: '2026-12-16T00:00:00Z'
        }))
      }))
    };
    const trimmed = trimConversations(many);
    expect(trimmed.conversations).toHaveLength(30);
    expect(trimmed.conversations[0]!.messages).toHaveLength(20);
    expect(trimmed.conversations[0]!.messages.at(-1)!.body).toBe('49');
  });
});
