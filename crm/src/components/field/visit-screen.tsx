'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { OfflineBar } from '@/components/pwa/offline-bar';
import { useOnline } from '@/components/pwa/use-online';
import { resizePhoto } from '@/lib/field/browser';
import { useField } from './field-provider';

type Detail = {
  notes: { id: string; kind: string; body: string; createdAt: string }[];
  photos: { id: string; caption: string | null; url: string; createdAt: string }[];
  signoffs: { id: string; signerName: string; statementText: string; signedAt: string }[];
};

export const SIGNOFF_STATEMENT = 'I confirm the work at this visit was completed as described.';
const TABS = ['Notes', 'Photos', 'Sign-off'] as const;

function Waiting() {
  return <span className='text-muted-foreground text-xs'>🕒 Waiting to upload</span>;
}

export function VisitScreen({ appointmentId }: { appointmentId: string }) {
  const { items, enqueue, discard, flush, lastUploadAt, staleWaiting } = useField();
  const online = useOnline();
  const [tab, setTab] = useState<(typeof TABS)[number]>('Notes');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/field/visit/${appointmentId}`, { cache: 'no-store' });
      if (res.status === 403 || res.status === 404) {
        setError('You are not assigned to this visit.');
        return;
      }
      if (!res.ok) throw new Error('load');
      setDetail((await res.json()) as Detail);
      setError(null);
    } catch {
      setError('Could not load this visit. Your queued work is still saved on this phone.');
    }
  }, [appointmentId]);

  useEffect(() => {
    // Loads from the server when the screen opens, an upload finishes, or the connection returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, lastUploadAt, online]);

  const mine = items.filter((i) => i.appointmentId === appointmentId);

  return (
    <div className='flex flex-col'>
      <OfflineBar />
      <div className='flex flex-col gap-4 p-4'>
        {staleWaiting ? (
          <p role='alert' className='text-destructive text-sm'>
            Open the app online to save your work.
          </p>
        ) : null}
        {!online ? (
          <p className='text-sm'>
            Offline. Your notes and photos are saved on this phone and will upload when you
            reconnect.
          </p>
        ) : null}
        {error ? (
          <p role='alert' className='text-sm'>
            {error}
          </p>
        ) : null}
        <div
          role='tablist'
          aria-label='Visit sections'
          className='bg-muted grid grid-cols-3 gap-1 rounded-lg p-1'
        >
          {TABS.map((t) => (
            <button
              key={t}
              role='tab'
              aria-selected={tab === t}
              type='button'
              onClick={() => setTab(t)}
              className={`min-h-12 rounded-md text-sm font-medium ${tab === t ? 'bg-card shadow-xs' : ''}`}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === 'Notes' ? (
          <NotesTab
            appointmentId={appointmentId}
            detail={detail}
            queued={mine.filter((i) => i.kind === 'note')}
            enqueue={enqueue}
            discard={discard}
          />
        ) : tab === 'Photos' ? (
          <PhotosTab
            appointmentId={appointmentId}
            detail={detail}
            queued={mine.filter((i) => i.kind === 'photo')}
            enqueue={enqueue}
            discard={discard}
            retry={flush}
          />
        ) : (
          <SignoffTab
            appointmentId={appointmentId}
            detail={detail}
            queued={mine.filter((i) => i.kind === 'signoff')}
            enqueue={enqueue}
            discard={discard}
          />
        )}
      </div>
    </div>
  );
}

type TabProps = {
  appointmentId: string;
  detail: Detail | null;
  queued: ReturnType<typeof useField>['items'];
  enqueue: ReturnType<typeof useField>['enqueue'];
  discard: ReturnType<typeof useField>['discard'];
};

function Failed({
  item,
  discard
}: {
  item: TabProps['queued'][number];
  discard: TabProps['discard'];
}) {
  if (item.status !== 'failed') return <Waiting />;
  return (
    <span className='text-destructive flex items-center gap-2 text-xs'>
      {item.error ?? 'Could not upload.'}
      <Button size='sm' variant='outline' onClick={() => void discard(item.id)}>
        Discard
      </Button>
    </span>
  );
}

function NotesTab({ appointmentId, detail, queued, enqueue, discard }: TabProps) {
  const [body, setBody] = useState('');
  const [saved, setSaved] = useState(false);
  async function save() {
    const text = body.trim();
    if (!text) return;
    await enqueue({
      id: crypto.randomUUID(),
      kind: 'note',
      appointmentId,
      payload: { body: text }
    });
    setBody('');
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }
  return (
    <section aria-label='Notes' className='flex flex-col gap-3'>
      <label htmlFor='field-note' className='text-sm font-medium'>
        Add a note
      </label>
      <Textarea
        id='field-note'
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={5}
        maxLength={10000}
      />
      <div className='flex items-center gap-3'>
        <Button className='min-h-12' onClick={() => void save()} disabled={!body.trim()}>
          Save note
        </Button>
        {saved ? (
          <span role='status' className='text-sm'>
            Saved
          </span>
        ) : null}
      </div>
      <ul className='flex flex-col gap-2'>
        {queued.map((i) => (
          <li key={i.id} className='bg-card border-border rounded-lg border p-3 text-sm'>
            <p>{String(i.payload.body)}</p>
            <Failed item={i} discard={discard} />
          </li>
        ))}
        {detail?.notes.map((n) => (
          <li key={n.id} className='bg-card border-border rounded-lg border p-3 text-sm'>
            <p>{n.body}</p>
            <span className='text-muted-foreground text-xs'>
              {new Date(n.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PhotosTab({
  appointmentId,
  detail,
  queued,
  enqueue,
  discard,
  retry
}: TabProps & { retry: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function onPick(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    for (const file of Array.from(files)) {
      const { blob, contentType } = await resizePhoto(file);
      await enqueue({
        id: crypto.randomUUID(),
        kind: 'photo',
        appointmentId,
        payload: { blob, contentType, caption: '' }
      });
    }
    setBusy(false);
    if (input.current) input.current.value = '';
  }
  const done = detail?.photos.length ?? 0;
  return (
    <section aria-label='Photos' className='flex flex-col gap-3'>
      <input
        ref={input}
        id='field-photo'
        aria-label='Choose photos'
        tabIndex={-1}
        type='file'
        accept='image/*'
        capture='environment'
        multiple
        className='sr-only'
        onChange={(e) => void onPick(e.target.files)}
      />
      <Button className='min-h-12' disabled={busy} onClick={() => input.current?.click()}>
        Take or add photo
      </Button>
      {queued.length > 0 ? (
        <p className='text-sm'>
          {done} of {done + queued.length} photos uploaded
          <Button size='sm' variant='ghost' className='ml-2' onClick={() => void retry()}>
            Upload now
          </Button>
        </p>
      ) : null}
      <ul className='grid grid-cols-2 gap-2'>
        {queued.map((i) => (
          <li key={i.id} className='bg-card border-border rounded-lg border p-3 text-sm'>
            Photo
            <Failed item={i} discard={discard} />
          </li>
        ))}
        {detail?.photos.map((p) => (
          <li key={p.id}>
            {/* Signed link, five minutes. A plain img keeps it simple; the file is already resized. */}
            {/* oxlint-disable-next-line nextjs/no-img-element */}
            <img
              src={p.url}
              alt={p.caption ?? 'Visit photo'}
              className='aspect-square w-full rounded-lg object-cover'
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SignoffTab({ appointmentId, detail, queued, enqueue, discard }: TabProps) {
  const [name, setName] = useState('');
  const [agree, setAgree] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  function pos(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * e.currentTarget.width,
      y: ((e.clientY - r.top) / r.height) * e.currentTarget.height
    };
  }
  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const ctx = e.currentTarget.getContext('2d')!;
    const { x, y } = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext('2d')!;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#281F1C';
    const { x, y } = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setDrawn(true);
  }
  function clear() {
    const c = canvas.current;
    if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setDrawn(false);
  }
  async function submit() {
    const signaturePng = drawn ? canvas.current!.toDataURL('image/png').split(',')[1] : undefined;
    await enqueue({
      id: crypto.randomUUID(),
      kind: 'signoff',
      appointmentId,
      payload: { signerName: name.trim(), statementText: SIGNOFF_STATEMENT, signaturePng }
    });
    setName('');
    setAgree(false);
    clear();
  }
  return (
    <section aria-label='Sign-off' className='flex flex-col gap-3'>
      {detail?.signoffs.map((s) => (
        <p key={s.id} className='bg-card border-border rounded-lg border p-3 text-sm'>
          Signed by {s.signerName} on{' '}
          {new Date(s.signedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
        </p>
      ))}
      {queued.map((i) => (
        <p key={i.id} className='bg-card border-border rounded-lg border p-3 text-sm'>
          Sign-off by {String(i.payload.signerName)} <Failed item={i} discard={discard} />
        </p>
      ))}
      <p className='text-sm'>{SIGNOFF_STATEMENT}</p>
      <label htmlFor='signer-name' className='text-sm font-medium'>
        Customer name
      </label>
      <Input
        id='signer-name'
        value={name}
        onChange={(e) => setName(e.target.value)}
        className='min-h-12'
      />
      <label className='flex min-h-12 items-center gap-3 text-sm'>
        <input
          type='checkbox'
          className='size-6'
          checked={agree}
          onChange={(e) => setAgree(e.target.checked)}
        />
        I agree
      </label>
      <details>
        <summary className='min-h-12 text-sm leading-[3rem]'>
          Add a drawn signature (optional)
        </summary>
        <canvas
          ref={canvas}
          width={600}
          height={240}
          aria-label='Signature pad'
          className='border-border bg-card w-full touch-none rounded-lg border'
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drawing.current = false)}
        />
        <Button variant='outline' className='mt-2 min-h-12' onClick={clear}>
          Clear
        </Button>
      </details>
      <Button className='min-h-12' disabled={!name.trim() || !agree} onClick={() => void submit()}>
        Save sign-off
      </Button>
    </section>
  );
}
