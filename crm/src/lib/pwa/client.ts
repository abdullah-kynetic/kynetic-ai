'use client';
import { IndexedDbOfflineStore } from './offline';
import { IndexedDbQueueStore } from '../field/browser';
import { SIGN_OUT_BLOCKED, unsentCount } from '../field/queue';
import { authClient } from '../auth-client';

// Browser-only helpers shared by the PWA provider and the field screens.

export function sendTelemetry(event: 'install' | 'offline_load' | 'sw_update') {
  void fetch('/api/pwa/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event }),
    keepalive: true
  }).catch(() => undefined);
}

/** Deletes the phone's saved reads, the worker's caches and (only when empty) the upload queue. */
export async function purgeDeviceData(): Promise<void> {
  await new IndexedDbOfflineStore().clearAll().catch(() => undefined);
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    reg?.active?.postMessage({ type: 'purge' });
  }
  if ('caches' in window) {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  }
}

/**
 * Signs out after saving the phone's data. Blocked, with a warning, while anything waits to upload
 * (SPEC-6-08-A9). On success the saved reads and caches are purged first (SPEC-6-07-A3).
 */
export async function signOutSafely(): Promise<
  { blocked: true; message: string } | { blocked: false }
> {
  const queue = new IndexedDbQueueStore();
  if ((await unsentCount(queue).catch(() => 0)) > 0)
    return { blocked: true, message: SIGN_OUT_BLOCKED };
  await queue.clear().catch(() => undefined);
  await purgeDeviceData();
  await authClient.signOut();
  return { blocked: false };
}
