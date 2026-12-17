'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { sendTelemetry } from '@/lib/pwa/client';

// SPEC-6-07. Shows the install banner (Android prompt, iOS instructions). The worker itself is registered by
// ServiceWorkerRegistrar. Both are mounted by the field screens only, so no other page of the portal runs
// any of this code.

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

const SNOOZE_KEY = 'kynetic.install.snoozedUntil';
const SESSIONS_KEY = 'kynetic.sessions';
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

type Install = { kind: 'prompt' | 'ios' | null; install: () => Promise<void>; dismiss: () => void };
const InstallContext = createContext<Install>({
  kind: null,
  install: async () => {},
  dismiss: () => {}
});
export const useInstall = () => useContext(InstallContext);

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function PwaProvider({
  enabled,
  children
}: {
  enabled: boolean;
  children?: React.ReactNode;
}) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const sessions = Number(localStorage.getItem(SESSIONS_KEY) ?? '0') + 1;
    if (!sessionStorage.getItem('kynetic.session.counted')) {
      sessionStorage.setItem('kynetic.session.counted', '1');
      localStorage.setItem(SESSIONS_KEY, String(sessions));
    }
    const eligible =
      Number(localStorage.getItem(SESSIONS_KEY) ?? '0') >= 2 &&
      Date.now() > Number(localStorage.getItem(SNOOZE_KEY) ?? '0') &&
      window.top === window.self &&
      !isStandalone();
    if (!eligible) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      sendTelemetry('install');
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // iOS Safari has no prompt API, so it gets instructions.
    const ua = navigator.userAgent;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (/iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua)) setIos(true);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [enabled]);

  const dismiss = useCallback(() => {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
    setHidden(true);
  }, []);
  const install = useCallback(async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice.catch(() => undefined);
    setDeferred(null);
  }, [deferred]);

  const value = useMemo<Install>(
    () => ({
      kind: hidden || !enabled ? null : deferred ? 'prompt' : ios ? 'ios' : null,
      install,
      dismiss
    }),
    [hidden, enabled, deferred, ios, install, dismiss]
  );
  return <InstallContext.Provider value={value}>{children}</InstallContext.Provider>;
}

/**
 * Registers the worker. Mounted by the field screens only: the worker exists to open `/field` offline, so
 * the rest of the portal is never put behind it. With the flag off it renders nothing and registers
 * nothing (an old worker is removed by the kill switch served at /sw.js).
 */
export function ServiceWorkerRegistrar({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (cancelled) return;
        const announce = (worker: ServiceWorker | null) => {
          if (!worker || !navigator.serviceWorker.controller) return;
          sendTelemetry('sw_update');
          toast('A new version is ready.', {
            duration: Infinity,
            action: {
              label: 'Reload',
              onClick: () => {
                worker.postMessage({ type: 'SKIP_WAITING' });
                navigator.serviceWorker.addEventListener(
                  'controllerchange',
                  () => location.reload(),
                  {
                    once: true
                  }
                );
              }
            }
          });
        };
        if (reg.waiting) announce(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w?.addEventListener('statechange', () => {
            if (w.state === 'installed') announce(w);
          });
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return null;
}

export function InstallBanner() {
  const { kind, install, dismiss } = useInstall();
  if (!kind) return null;
  return (
    <section
      aria-label='Install the app'
      className='bg-card border-border flex flex-col gap-3 rounded-lg border p-4'
    >
      <p className='text-sm'>
        {kind === 'ios'
          ? 'Tap Share, then Add to Home Screen, for faster access and today’s schedule offline.'
          : 'Install the app for faster access and today’s schedule offline.'}
      </p>
      <div className='flex gap-2'>
        {kind === 'prompt' ? (
          <Button className='min-h-12' onClick={() => void install()}>
            Install
          </Button>
        ) : null}
        <Button className='min-h-12' variant='outline' onClick={dismiss}>
          Not now
        </Button>
      </div>
    </section>
  );
}
