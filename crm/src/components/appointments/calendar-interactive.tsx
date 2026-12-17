'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useTransition,
  type ReactNode
} from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { firstConflict } from '@/components/calendar/layout';
import { zonedDateTime, zonedLocalTime, zonedTimeLabel } from './model';

// SPEC-2-04 interactions on the staff calendar: drag a card to an hour cell (A2), the same move by
// keyboard through a dialog (A4, WCAG 2.5.7), a tap-to-open drawer with Move, Complete, No show and
// Cancel at phone width with drag off (A6), and a read-only calendar for view-as (A7). Every write
// goes through the existing server actions; the database stays the authority on conflicts.

export type InteractiveItem = {
  id: string;
  startsAt: string;
  endsAt: string;
  updatedAt: string;
  status: string;
  contactName: string | null;
};

export type MoveResult =
  | { ok: true; updatedAt: string }
  | { ok: false; reason: 'conflict' | 'stale' | 'read_only' | 'invalid' };

type Actions = {
  moveAction: (
    id: string,
    startsAt: string,
    endsAt: string,
    expectedUpdatedAt: string
  ) => Promise<MoveResult>;
  statusAction: (id: string, status: 'completed' | 'no_show') => Promise<void>;
  cancelAction: (id: string) => Promise<void>;
};

export const READ_ONLY_TEXT = 'You can view but not change the calendar.';
const STATUS_TEXT: Record<string, string> = {
  scheduled: 'Scheduled',
  completed: '✓ Completed',
  no_show: '⚠ No show',
  cancelled: '✕ Cancelled'
};

type Ctx = {
  timeZone: string;
  canEdit: boolean;
  phone: boolean;
  items: InteractiveItem[];
  draggingId: string | null;
  setDraggingId: (id: string | null) => void;
  open: (id: string) => void;
  moveTo: (item: InteractiveItem, startMs: number) => void;
};
const CalendarContext = createContext<Ctx | null>(null);
const useCalendar = () => {
  const ctx = useContext(CalendarContext);
  if (!ctx) throw new Error('Calendar parts must sit inside CalendarInteractions');
  return ctx;
};

function usePhoneWidth() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

const nameOf = (item: InteractiveItem) => item.contactName ?? 'Appointment';

export function CalendarInteractions({
  timeZone,
  canEdit,
  items,
  children,
  ...actions
}: Actions & {
  timeZone: string;
  canEdit: boolean;
  items: InteractiveItem[];
  children: ReactNode;
}) {
  const router = useRouter();
  const phone = usePhoneWidth();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const opened = items.find((item) => item.id === openId) ?? null;

  const send = async (item: InteractiveItem, startMs: number, version: string) => {
    const duration = new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime();
    return actions.moveAction(
      item.id,
      new Date(startMs).toISOString(),
      new Date(startMs + duration).toISOString(),
      version
    );
  };

  const moveTo = (item: InteractiveItem, startMs: number) => {
    if (!canEdit) {
      setBanner(READ_ONLY_TEXT);
      return;
    }
    const duration = new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime();
    const others = items
      .filter((other) => other.status !== 'cancelled')
      .map((other) => ({
        ...other,
        startMs: new Date(other.startsAt).getTime(),
        endMs: new Date(other.endsAt).getTime()
      }));
    const clash = firstConflict({ id: item.id, startMs, endMs: startMs + duration }, others);
    if (clash) {
      // The card snaps back: nothing is sent.
      setBanner(
        `That time overlaps ${nameOf(clash)} at ${zonedTimeLabel(clash.startsAt, timeZone)}. Pick another time.`
      );
      return;
    }
    const previousStart = new Date(item.startsAt).getTime();
    startTransition(async () => {
      const result = await send(item, startMs, item.updatedAt);
      if (result.ok) {
        setBanner(null);
        setOpenId(null);
        toast(`Moved to ${zonedTimeLabel(new Date(startMs), timeZone)}`, {
          duration: 8000,
          action: {
            label: 'Undo',
            onClick: () =>
              startTransition(async () => {
                const undo = await send({ ...item }, previousStart, result.updatedAt);
                if (undo.ok) toast('Move undone');
                else toast.error('Could not undo. The appointment changed since.');
                router.refresh();
              })
          }
        });
      } else if (result.reason === 'conflict') {
        setBanner('That time overlaps another appointment. Pick another time.');
      } else if (result.reason === 'stale') {
        toast.error('This appointment changed. Reloaded.');
      } else if (result.reason === 'read_only') {
        setBanner(READ_ONLY_TEXT);
      } else {
        setBanner('That time is not available. Pick another time.');
      }
      router.refresh();
    });
  };

  return (
    <CalendarContext.Provider
      value={{
        timeZone,
        canEdit,
        phone,
        items,
        draggingId,
        setDraggingId,
        open: setOpenId,
        moveTo
      }}
    >
      {!canEdit ? <p className='rounded border p-3 text-sm'>{READ_ONLY_TEXT}</p> : null}
      {banner ? (
        <p role='alert' className='rounded border border-destructive p-3 text-sm'>
          {banner}
        </p>
      ) : null}
      {children}
      <Dialog open={opened !== null} onOpenChange={(next) => (next ? null : setOpenId(null))}>
        {opened ? (
          <AppointmentDialog
            item={opened}
            onDone={() => {
              setOpenId(null);
              router.refresh();
            }}
            {...actions}
          />
        ) : null}
      </Dialog>
    </CalendarContext.Provider>
  );
}

function AppointmentDialog({
  item,
  onDone,
  statusAction,
  cancelAction
}: Actions & { item: InteractiveItem; onDone: () => void }) {
  const { timeZone, canEdit, moveTo } = useCalendar();
  const when = zonedDateTime(item.startsAt, timeZone);
  const hh = String(Math.floor(when.minutes / 60)).padStart(2, '0');
  const mm = String(when.minutes % 60).padStart(2, '0');
  const [date, setDate] = useState(when.date);
  const [time, setTime] = useState(`${hh}:${mm}`);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pending, startTransition] = useTransition();
  const editable = canEdit && item.status === 'scheduled';
  const run = (fn: () => Promise<void>) =>
    startTransition(async () => {
      await fn();
      onDone();
    });

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{nameOf(item)}</DialogTitle>
        <DialogDescription>
          {when.date} at {zonedTimeLabel(item.startsAt, timeZone)} ·{' '}
          {STATUS_TEXT[item.status] ?? item.status}. Times are {timeZone}.
        </DialogDescription>
      </DialogHeader>
      {!canEdit ? <p>{READ_ONLY_TEXT}</p> : null}
      {editable ? (
        <form
          className='grid gap-3 sm:grid-cols-3'
          onSubmit={(event) => {
            event.preventDefault();
            const [h, m] = time.split(':').map(Number);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(h) || Number.isNaN(m)) return;
            moveTo(item, zonedLocalTime(date, h! * 60 + m!, timeZone).getTime());
          }}
        >
          <div className='grid gap-1'>
            <label htmlFor={`move-date-${item.id}`}>New date</label>
            <Input
              id={`move-date-${item.id}`}
              type='date'
              value={date}
              required
              onChange={(event) => setDate(event.target.value)}
            />
          </div>
          <div className='grid gap-1'>
            <label htmlFor={`move-time-${item.id}`}>New start time</label>
            <Input
              id={`move-time-${item.id}`}
              type='time'
              step={900}
              value={time}
              required
              onChange={(event) => setTime(event.target.value)}
            />
          </div>
          <Button type='submit' className='self-end' disabled={pending}>
            Move
          </Button>
        </form>
      ) : null}
      {editable ? (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={pending}
            onClick={() => run(() => statusAction(item.id, 'completed'))}
          >
            Mark completed
          </Button>
          <Button
            type='button'
            variant='outline'
            disabled={pending}
            onClick={() => run(() => statusAction(item.id, 'no_show'))}
          >
            Mark no show
          </Button>
          {confirmCancel ? (
            <Button
              type='button'
              variant='destructive'
              disabled={pending}
              onClick={() => run(() => cancelAction(item.id))}
            >
              Yes, cancel it
            </Button>
          ) : (
            <Button
              type='button'
              variant='outline'
              disabled={pending}
              onClick={() => setConfirmCancel(true)}
            >
              Cancel appointment
            </Button>
          )}
        </div>
      ) : null}
    </DialogContent>
  );
}

/** One appointment. A button, so Enter opens the move dialog; draggable on wide screens. */
export function AppointmentCard({ item, label }: { item: InteractiveItem; label: string }) {
  const { canEdit, phone, open, setDraggingId } = useCalendar();
  const draggable = canEdit && !phone && item.status === 'scheduled';
  return (
    <button
      type='button'
      className='hover:bg-muted min-h-11 w-full rounded border p-2 text-left text-sm'
      data-appointment-id={item.id}
      data-status={item.status}
      draggable={draggable}
      title={canEdit ? undefined : READ_ONLY_TEXT}
      onClick={() => open(item.id)}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.id);
        event.dataTransfer.effectAllowed = 'move';
        setDraggingId(item.id);
      }}
      onDragEnd={() => setDraggingId(null)}
    >
      <span className='font-medium'>{label}</span> · {nameOf(item)} ·{' '}
      <span>{STATUS_TEXT[item.status] ?? item.status}</span>
    </button>
  );
}

/** An hour cell on the day or week grid. Accepts a dropped card; shades red when it would overlap. */
export function DropCell({
  day,
  hour,
  outsideHours,
  children
}: {
  day: string;
  hour: number;
  outsideHours: boolean;
  children: ReactNode;
}) {
  const { timeZone, canEdit, phone, items, draggingId, moveTo, setDraggingId } = useCalendar();
  const [over, setOver] = useState<null | 'ok' | 'conflict'>(null);
  const startMs = () => zonedLocalTime(day, hour * 60, timeZone).getTime();
  const accepts = canEdit && !phone;
  return (
    <td
      className={`border p-1 align-top ${outsideHours ? 'bg-muted' : ''} ${
        over === 'conflict' ? 'bg-destructive/20' : over === 'ok' ? 'bg-primary/10' : ''
      }`}
      data-outside-hours={outsideHours ? 'true' : undefined}
      data-cell={`${day}T${String(hour).padStart(2, '0')}`}
      data-drop-state={over ?? undefined}
      onDragEnter={(event) => {
        if (accepts) event.preventDefault();
      }}
      onDragOver={(event) => {
        // Always accept the drop on a wide editable grid: the first dragover can arrive before the
        // dragstart state has rendered, and an unaccepted dragover means the browser never drops.
        if (!accepts) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (!draggingId) return;
        const moving = items.find((item) => item.id === draggingId);
        if (!moving) return;
        const start = startMs();
        const duration = new Date(moving.endsAt).getTime() - new Date(moving.startsAt).getTime();
        const clash = firstConflict(
          { id: moving.id, startMs: start, endMs: start + duration },
          items
            .filter((other) => other.status !== 'cancelled')
            .map((other) => ({
              id: other.id,
              startMs: new Date(other.startsAt).getTime(),
              endMs: new Date(other.endsAt).getTime()
            }))
        );
        setOver(clash ? 'conflict' : 'ok');
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(event) => {
        setOver(null);
        if (!accepts) return;
        event.preventDefault();
        const id = event.dataTransfer.getData('text/plain') || draggingId;
        setDraggingId(null);
        const moving = items.find((item) => item.id === id);
        if (moving) moveTo(moving, startMs());
      }}
    >
      {children}
    </td>
  );
}
