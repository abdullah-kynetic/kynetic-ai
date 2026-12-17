'use client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { IndexedDbQueueStore, sendQueueItem } from '@/lib/field/browser';
import { flushQueue, staleWarning, type QueueItem } from '@/lib/field/queue';

// Identity for the device cache key, plus the upload queue shared by every field screen.

type FieldContextValue = {
  userId: string;
  tenantId: string;
  items: QueueItem[];
  enqueue: (item: Omit<QueueItem, 'attempts' | 'status' | 'createdAt'>) => Promise<void>;
  flush: () => Promise<void>;
  discard: (id: string) => Promise<void>;
  lastUploadAt: number | null;
  staleWaiting: boolean;
};

const FieldContext = createContext<FieldContextValue | null>(null);
export function useField(): FieldContextValue {
  const v = useContext(FieldContext);
  if (!v) throw new Error('useField needs FieldProvider');
  return v;
}

export function FieldProvider({
  userId,
  tenantId,
  children
}: {
  userId: string;
  tenantId: string;
  children: React.ReactNode;
}) {
  const store = useRef(new IndexedDbQueueStore());
  const sending = useRef({ current: false });
  const [items, setItems] = useState<QueueItem[]>([]);
  const [lastUploadAt, setLastUploadAt] = useState<number | null>(null);
  const [staleWaiting, setStaleWaiting] = useState(false);

  const refresh = useCallback(async () => {
    const list = await store.current.list().catch(() => []);
    setItems(list);
    setStaleWaiting(staleWarning(list, Date.now()));
  }, []);

  const flush = useCallback(async () => {
    if (!navigator.onLine) return;
    const result = await flushQueue(store.current, sendQueueItem, sending.current);
    if (result.sent > 0) setLastUploadAt(Date.now());
    await refresh();
  }, [refresh]);

  const enqueue = useCallback<FieldContextValue['enqueue']>(
    async (item) => {
      await store.current.put({ ...item, createdAt: Date.now(), attempts: 0, status: 'waiting' });
      await refresh();
      void flush();
    },
    [refresh, flush]
  );

  const discard = useCallback(
    async (id: string) => {
      await store.current.remove(id);
      await refresh();
    },
    [refresh]
  );

  useEffect(() => {
    void refresh().then(() => flush());
    const onOnline = () => void flush();
    const onVisible = () => document.visibilityState === 'visible' && void flush();
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(() => void flush(), 30_000);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [refresh, flush]);

  const value = useMemo(
    () => ({
      userId,
      tenantId,
      items,
      enqueue,
      flush,
      discard,
      lastUploadAt,
      staleWaiting
    }),
    [userId, tenantId, items, enqueue, flush, discard, lastUploadAt, staleWaiting]
  );
  return <FieldContext.Provider value={value}>{children}</FieldContext.Provider>;
}
