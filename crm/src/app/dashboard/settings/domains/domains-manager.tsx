'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatusPill } from '@/components/ui/status-pill';
import { Switch } from '@/components/ui/switch';
import {
  addDomainAction,
  recheckDomainAction,
  removeDomainAction,
  setPrimaryDomainAction,
  setRedirectDomainAction,
  type DomainsResult
} from './actions';
import { BADGE, COPY, ERROR_TEXT, type HostView } from './copy';

/** SPEC-7-05 section 10: one card per domain, with its records while it waits for DNS. */
export function DomainsManager({
  initialHosts,
  flagOn,
  canManage,
  canCheck,
  portalAddress
}: {
  initialHosts: HostView[];
  flagOn: boolean;
  canManage: boolean;
  canCheck: boolean;
  portalAddress: string;
}) {
  const [hosts, setHosts] = useState(initialHosts);
  const [hostname, setHostname] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function apply(call: () => Promise<DomainsResult>, after?: () => void) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await call();
        if (result.ok) {
          setHosts(result.hosts);
          if (result.notice) setMessage({ ok: true, text: result.notice });
          after?.();
        } else {
          setMessage({ ok: false, text: result.message });
        }
      } catch {
        setMessage({ ok: false, text: COPY.error });
      }
    });
  }

  const hasLive = hosts.some((h) => h.status === 'active');
  const hasPrimary = hosts.some((h) => h.isCanonical && h.status === 'active');

  return (
    <div className='flex flex-col gap-4'>
      {!flagOn ? (
        <p role='status' className='bg-card rounded-lg border p-3 text-sm'>
          {COPY.flagOff}
        </p>
      ) : null}
      {message ? (
        <p
          role={message.ok ? 'status' : 'alert'}
          className={`rounded-lg border p-3 text-sm ${message.ok ? 'bg-card' : 'text-alert'}`}
        >
          {message.text}
        </p>
      ) : null}

      {canManage ? (
        <form
          className='bg-card flex flex-col gap-2 rounded-xl border p-4 sm:flex-row sm:items-end'
          onSubmit={(e) => {
            e.preventDefault();
            const name = hostname.trim();
            if (!name) return;
            apply(
              () => addDomainAction(name),
              () => setHostname('')
            );
          }}
        >
          <div className='flex flex-1 flex-col gap-1.5'>
            <Label htmlFor='domain-name'>Domain name</Label>
            <Input
              id='domain-name'
              placeholder='book.yourshop.com'
              autoComplete='off'
              inputMode='url'
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              disabled={!flagOn || pending}
            />
          </div>
          <Button type='submit' disabled={!flagOn || pending || !hostname.trim()}>
            Add domain
          </Button>
        </form>
      ) : (
        <p className='text-muted-foreground text-sm'>{COPY.staffOnly}</p>
      )}

      {hosts.length === 0 ? (
        <div className='bg-card rounded-xl border p-6 text-sm'>{COPY.empty}</div>
      ) : (
        <ul className='flex flex-col gap-3'>
          {hosts.map((h) => (
            <HostCard
              key={h.id}
              host={h}
              flagOn={flagOn}
              pending={pending}
              canManage={canManage}
              canCheck={canCheck}
              hasLive={hasLive}
              hasPrimary={hasPrimary}
              portalAddress={portalAddress}
              apply={apply}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function HostCard({
  host,
  flagOn,
  pending,
  canManage,
  canCheck,
  hasLive,
  hasPrimary,
  portalAddress,
  apply
}: {
  host: HostView;
  flagOn: boolean;
  pending: boolean;
  canManage: boolean;
  canCheck: boolean;
  hasLive: boolean;
  hasPrimary: boolean;
  portalAddress: string;
  apply: (call: () => Promise<DomainsResult>, after?: () => void) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const badge = BADGE[host.status];
  const reason = host.lastErrorCode ? ERROR_TEXT[host.lastErrorCode] : undefined;
  const waiting = host.status === 'pending_dns';
  const certificate = host.status === 'dns_verified' || host.status === 'cert_pending';
  const live = host.status === 'active';
  const showRecords = waiting || host.status === 'cert_failed' || host.status === 'dns_lost';
  const disabled = !flagOn || pending;

  return (
    <li className='bg-card flex flex-col gap-3 rounded-xl border p-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <span className='font-medium break-all'>{host.hostname}</span>
          <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
          {host.isCanonical && live ? <StatusPill tone='neutral'>Primary</StatusPill> : null}
        </div>
        {live ? (
          <a
            href={`https://${host.hostname}`}
            target='_blank'
            rel='noreferrer'
            className='text-primary-text text-sm underline'
          >
            Open
          </a>
        ) : null}
      </div>

      {waiting ? <p className='text-muted-foreground text-sm'>{COPY.waiting}</p> : null}
      {certificate ? <p className='text-muted-foreground text-sm'>{COPY.certificate}</p> : null}
      {host.status === 'dns_lost' ? (
        <p className='text-alert text-sm'>{COPY.dnsLost(portalAddress)}</p>
      ) : null}
      {reason && host.status !== 'active' ? <p className='text-sm'>{reason}</p> : null}

      {showRecords ? (
        <div className='flex flex-col gap-2'>
          <p className='text-sm'>Add these records at your domain provider:</p>
          <ul className='flex flex-col gap-2'>
            {host.records.map((r) => (
              <li
                key={`${r.type}-${r.name}-${r.value}`}
                className='bg-muted/40 grid gap-1 rounded-lg p-3 text-sm sm:grid-cols-[4rem_1fr_1fr_auto] sm:items-center'
              >
                <span className='font-medium'>{r.type}</span>
                <code className='break-all'>{r.name}</code>
                <code className='break-all'>{r.value}</code>
                <CopyButton value={r.value} label={`Copy ${r.type} value`} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className='flex flex-wrap items-center gap-3'>
        {canCheck && !live && !certificate ? (
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={disabled}
            onClick={() => apply(() => recheckDomainAction(host.id))}
          >
            Check now
          </Button>
        ) : null}
        {canManage && live ? (
          <div className='flex items-center gap-2 text-sm'>
            <Switch
              id={`primary-${host.id}`}
              checked={host.isCanonical}
              disabled={disabled}
              onCheckedChange={(on) => apply(() => setPrimaryDomainAction(host.id, on))}
            />
            <Label htmlFor={`primary-${host.id}`}>Primary</Label>
          </div>
        ) : null}
        {canManage && live && !host.isCanonical && hasLive && hasPrimary ? (
          <div className='flex items-center gap-2 text-sm'>
            <Switch
              id={`redirect-${host.id}`}
              checked={host.redirectToCanonical}
              disabled={disabled}
              onCheckedChange={(on) => apply(() => setRedirectDomainAction(host.id, on))}
            />
            <Label htmlFor={`redirect-${host.id}`}>Redirect to primary</Label>
          </div>
        ) : null}
        {canManage && !confirming ? (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            disabled={disabled}
            onClick={() => setConfirming(true)}
          >
            Remove
          </Button>
        ) : null}
      </div>

      {canManage && confirming ? (
        <form
          className='flex flex-col gap-2 sm:flex-row sm:items-end'
          onSubmit={(e) => {
            e.preventDefault();
            apply(
              () => removeDomainAction(host.id, typed),
              () => setConfirming(false)
            );
          }}
        >
          <div className='flex flex-1 flex-col gap-1.5'>
            <Label htmlFor={`remove-${host.id}`}>{COPY.confirmRemove}</Label>
            <Input
              id={`remove-${host.id}`}
              autoComplete='off'
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <div className='flex gap-2'>
            <Button
              type='submit'
              variant='destructive'
              size='sm'
              disabled={disabled || typed.trim().toLowerCase() !== host.hostname}
            >
              Remove domain
            </Button>
            <Button type='button' variant='ghost' size='sm' onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type='button'
      variant='outline'
      size='sm'
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}
