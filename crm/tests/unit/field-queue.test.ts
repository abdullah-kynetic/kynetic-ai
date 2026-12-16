import { describe, expect, it } from 'vitest';
import {
  flushQueue,
  MemoryQueueStore,
  outcomeForStatus,
  staleWarning,
  unsentCount,
  type QueueItem,
  THREE_DAYS_MS
} from '../../src/lib/field/queue';

const item = (id: string, createdAt = 1): QueueItem => ({
  id,
  kind: 'note',
  appointmentId: 'a',
  createdAt,
  attempts: 0,
  status: 'waiting',
  payload: { body: 'x' }
});

describe('SPEC-6-08 device queue', () => {
  it('SPEC-6-08-A1: an item saved offline is uploaded once, even if the flush runs twice', async () => {
    const store = new MemoryQueueStore();
    await store.put(item('n1'));
    const sentIds: string[] = [];
    let online = false;
    const send = async (i: QueueItem) => {
      if (!online) throw new TypeError('no signal');
      sentIds.push(i.id);
      return outcomeForStatus(201);
    };
    const offlineRun = await flushQueue(store, send);
    expect(offlineRun).toEqual({ sent: 0, waiting: 1, failed: 0 });
    expect((await store.list())[0]!.attempts).toBe(1);
    online = true;
    const guard = { current: false };
    const [a, b] = await Promise.all([
      flushQueue(store, send, guard),
      flushQueue(store, send, guard)
    ]);
    expect(sentIds).toEqual(['n1']);
    expect(a.sent + b.sent).toBe(1);
    expect(await store.list()).toEqual([]);
  });

  it('keeps order: a transient failure stops the run, a rejected item is marked failed and the rest continue', async () => {
    const store = new MemoryQueueStore();
    await store.put(item('a', 1));
    await store.put(item('b', 2));
    await store.put(item('c', 3));
    const result = await flushQueue(store, async (i) =>
      i.id === 'a' ? outcomeForStatus(400, 'bad') : outcomeForStatus(201)
    );
    expect(result).toEqual({ sent: 2, waiting: 0, failed: 1 });
    const left = await store.list();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: 'a', status: 'failed', error: 'bad' });
    const store2 = new MemoryQueueStore();
    await store2.put(item('x', 1));
    await store2.put(item('y', 2));
    const sent: string[] = [];
    await flushQueue(store2, async (i) => {
      sent.push(i.id);
      return outcomeForStatus(503);
    });
    expect(sent).toEqual(['x']);
  });

  it('maps statuses: duplicates (200) are done, auth failures are kept for later', () => {
    expect(outcomeForStatus(200).kind).toBe('done');
    expect(outcomeForStatus(403).kind).toBe('retry');
    expect(outcomeForStatus(413, 'too big')).toEqual({ kind: 'rejected', message: 'too big' });
  });

  it('SPEC-6-08-A9: unsent work is counted so sign-out can be blocked; failed items do not block', async () => {
    const store = new MemoryQueueStore();
    await store.put(item('a'));
    await store.put({ ...item('b'), status: 'failed' });
    expect(await unsentCount(store)).toBe(1);
    await store.clear();
    expect(await unsentCount(store)).toBe(0);
  });

  it('warns after 3 days of waiting items', () => {
    expect(staleWarning([item('a', 0)], THREE_DAYS_MS + 1)).toBe(true);
    expect(staleWarning([item('a', 0)], THREE_DAYS_MS - 1)).toBe(false);
  });
});
