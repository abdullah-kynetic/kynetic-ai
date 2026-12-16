'use client';

import { Button } from '@/components/ui/button';
import { useState } from 'react';

type Connection = { toolkit: string; status: string; lastError: string | null };
type CatalogTool = {
  toolSlug: string;
  toolkit: string;
  accessClass: 'read' | 'write' | 'send';
  enabled: boolean;
};

const STATUS: Record<string, string> = {
  pending: 'Waiting for sign-in',
  active: 'Connected',
  needs_reconnect: 'Needs reconnect',
  revoked: 'Disconnected',
  failed: 'Failed'
};

const NOTE = {
  read: 'Can read',
  write: 'Can change',
  send: "Messages are sent only by Kynetic's checked sender."
} as const;

/** Connected tools: per-toolkit status plus Read and Write toggles. `send` tools are locked. */
export function ToolsManager({
  initialConnections,
  initialCatalog,
  isOwner
}: {
  initialConnections: Connection[];
  initialCatalog: CatalogTool[];
  isOwner: boolean;
}) {
  const [connections, setConnections] = useState(initialConnections);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(url: string, method: string, payload: unknown, done: string) {
    setBusy(true);
    setStatus(null);
    const res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setStatus({ ok: false, text: body.error?.message ?? 'Could not save.' });
      return null;
    }
    setStatus({ ok: true, text: done });
    return body;
  }

  async function refresh() {
    const res = await fetch('/api/tools/connections');
    const body = await res.json();
    setConnections(body.connections);
    setCatalog(body.catalog);
  }

  async function toggle(t: CatalogTool) {
    let confirmWrite = false;
    if (!t.enabled && t.accessClass === 'write') {
      confirmWrite = window.confirm(`Allow Kynetic to change things in ${t.toolkit}?`);
      if (!confirmWrite) return;
    }
    const body = await send(
      '/api/tools/allowed',
      'PUT',
      { toolSlug: t.toolSlug, enabled: !t.enabled, confirmWrite },
      'Saved.'
    );
    if (body) setCatalog(body.catalog);
  }

  const toolkits = [...new Set(catalog.map((c) => c.toolkit))];

  return (
    <div className='max-w-2xl space-y-6'>
      <div role='status' aria-live='polite' className='min-h-5 text-sm'>
        {status ? (
          <span className={status.ok ? 'text-foreground' : 'text-destructive'}>{status.text}</span>
        ) : null}
      </div>
      {toolkits.length === 0 ? (
        <p className='text-muted-foreground text-sm'>No tools are available to connect yet.</p>
      ) : (
        toolkits.map((kit) => {
          const conn = connections.find((c) => c.toolkit === kit);
          return (
            <section key={kit} className='bg-card space-y-3 rounded-xl border p-4'>
              <div className='flex items-center justify-between gap-3'>
                <div>
                  <h2 className='text-sm font-medium capitalize'>{kit}</h2>
                  <p className='text-muted-foreground text-xs'>
                    {conn ? STATUS[conn.status] : 'Not connected'}
                  </p>
                </div>
                {conn && conn.status !== 'revoked' ? (
                  <Button
                    variant='outline'
                    className='min-h-11'
                    disabled={busy}
                    onClick={async () => {
                      if (
                        await send(
                          '/api/tools/connections',
                          'DELETE',
                          { toolkit: kit },
                          'Disconnected.'
                        )
                      ) {
                        await refresh();
                      }
                    }}
                  >
                    Disconnect
                  </Button>
                ) : (
                  <Button
                    className='min-h-11'
                    disabled={busy}
                    onClick={async () => {
                      const body = await send(
                        '/api/tools/connections',
                        'POST',
                        { toolkit: kit },
                        'Sign in to finish connecting.'
                      );
                      if (body?.connectUrl) window.location.assign(body.connectUrl);
                    }}
                  >
                    {conn?.status === 'needs_reconnect' ? 'Reconnect' : 'Connect'}
                  </Button>
                )}
              </div>
              {conn?.status === 'needs_reconnect' ? (
                <p role='alert' className='text-sm'>
                  This connection needs to be signed in again.
                </p>
              ) : null}
              <ul className='space-y-2' aria-label={`${kit} tools`}>
                {catalog
                  .filter((t) => t.toolkit === kit)
                  .map((t) => {
                    const locked =
                      t.accessClass === 'send' || (t.accessClass === 'write' && !isOwner);
                    return (
                      <li
                        key={t.toolSlug}
                        className='flex items-center justify-between gap-3 text-sm'
                      >
                        <label className='flex min-h-11 items-center gap-3'>
                          <input
                            type='checkbox'
                            className='size-5'
                            checked={t.enabled}
                            disabled={busy || locked || conn?.status !== 'active'}
                            onChange={() => void toggle(t)}
                          />
                          <span>
                            {t.toolSlug}
                            <span className='text-muted-foreground block text-xs'>
                              {NOTE[t.accessClass]}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
