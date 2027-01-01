// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type ReactNode
} from 'react';
import { toast } from 'sonner';
import { firstConflict } from '@/components/calendar/layout';
import { cn } from '@/lib/utils';
import { KIND_CHIP, KIND_LABEL, type AppointmentKind } from './appointment-types';
import { AppointmentSheet } from './appointment-sheet';
import { zonedLocalTime, zonedTimeLabel } from './model';

// SPEC-2-04 interactions on the staff calendar: drag a card to an hour cell (A2), the same move by
// keyboard through the detail sheet (A4, WCAG 2.5.7), a tap-to-open sheet with Move, Complete, No
// show and Cancel at phone width with drag off (A6), and a read-only calendar for view-as (A7).
// Every write goes through the existing server actions; the database stays the authority on conflicts.

export type InteractiveItem = {
  id: string;
  startsAt: string;
  endsAt: string;
  updatedAt: string;
  status: string;
  contactName: string | null;
  contactId: string | null;
  kind: AppointmentKind;
  notes: string | null;
};

export type MoveResult =
  | { ok: true; updatedAt: string }
  | { ok: false; reason: 'conflict' | 'stale' | 'read_only' | 'invalid' };

export type CalendarActions = {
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
export const STATUS_TEXT: Record<string, string> = {
  scheduled: 'Scheduled',
  completed: '✓ Completed',
  no_show: '⚠ No show',
  cancelled: '✕ Cancelled'
};

type Ctx = {
  canEdit: boolean;
  phone: boolean;
  open: (id: string) => void;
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

export const nameOf = (item: InteractiveItem) => item.contactName ?? 'Appointment';

const span = (item: InteractiveItem) => ({
  id: item.id,
  startMs: new Date(item.startsAt).getTime(),
  endMs: new Date(item.endsAt).getTime()
});

const hourCell = (target: EventTarget) =>
  target instanceof Element ? target.closest<HTMLElement>('td[data-cell]') : null;

/**
 * Wraps the calendar: holds the open appointment and takes drops on any hour cell. One set of
 * handlers for the whole grid, so the cells themselves stay plain server markup.
 */
export function CalendarInteractions({
  timeZone,
  canEdit,
  items,
  initialOpenId,
  children,
  ...actions
}: CalendarActions & {
  timeZone: string;
  canEdit: boolean;
  /** Every appointment in the window, hidden types too: a drop must not land on a hidden one. */
  items: InteractiveItem[];
  initialOpenId?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const phone = usePhoneWidth();
  const dragging = useRef<string | null>(null);
  const marked = useRef<HTMLElement | null>(null);
  const [openId, setOpenId] = useState<string | null>(initialOpenId ?? null);
  const [banner, setBanner] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const opened = items.find((item) => item.id === openId) ?? null;
  const accepts = canEdit && !phone;

  const send = async (item: InteractiveItem, startMs: number, version: string) => {
    const duration = span(item).endMs - span(item).startMs;
    return actions.moveAction(
      item.id,
      new Date(startMs).toISOString(),
      new Date(startMs + duration).toISOString(),
      version
    );
  };

  const clashFor = (item: InteractiveItem, startMs: number) =>
    firstConflict(
      { id: item.id, startMs, endMs: startMs + (span(item).endMs - span(item).startMs) },
      items
        .filter((other) => other.status !== 'cancelled')
        .map((other) => ({ ...other, ...span(other) }))
    );

  const moveTo = (item: InteractiveItem, startMs: number) => {
    if (!canEdit) {
      setBanner(READ_ONLY_TEXT);
      return;
    }
    const clash = clashFor(item, startMs);
    if (clash) {
      // The card snaps back: nothing is sent.
      setBanner(
        `That time overlaps ${nameOf(clash)} at ${zonedTimeLabel(clash.startsAt, timeZone)}. Pick another time.`
      );
      return;
    }
    const previousStart = span(item).startMs;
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

  const mark = (cell: HTMLElement | null, state?: 'ok' | 'conflict') => {
    if (marked.current && marked.current !== cell) delete marked.current.dataset.dropState;
    marked.current = cell;
    if (cell && state) cell.dataset.dropState = state;
  };
  const startOf = (cell: HTMLElement) => {
    const [day, hour] = (cell.dataset.cell ?? '').split('T');
    return zonedLocalTime(day!, Number(hour) * 60, timeZone).getTime();
  };

  const drop = {
    onDragStart: (event: DragEvent) => {
      const card = (event.target as Element).closest<HTMLElement>('[data-appointment-id]');
      if (!card) return;
      dragging.current = card.dataset.appointmentId ?? null;
      event.dataTransfer.setData('text/plain', dragging.current ?? '');
      event.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => {
      dragging.current = null;
      mark(null);
    },
    onDragEnter: (event: DragEvent) => {
      if (accepts && hourCell(event.target)) event.preventDefault();
    },
    onDragOver: (event: DragEvent) => {
      // Always accept the drop on a wide editable grid: an unaccepted dragover means the browser
      // never drops.
      const cell = hourCell(event.target);
      if (!accepts || !cell) return mark(null);
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const moving = items.find((item) => item.id === dragging.current);
      if (moving) mark(cell, clashFor(moving, startOf(cell)) ? 'conflict' : 'ok');
    },
    onDrop: (event: DragEvent) => {
      const cell = hourCell(event.target);
      mark(null);
      if (!accepts || !cell) return;
      event.preventDefault();
      const id = event.dataTransfer.getData('text/plain') || dragging.current;
      dragging.current = null;
      const moving = items.find((item) => item.id === id);
      if (moving) moveTo(moving, startOf(cell));
    }
  };

  // Stable, so opening the sheet does not render every chip again.
  const card = useMemo(() => ({ canEdit, phone, open: setOpenId }), [canEdit, phone]);

  const alert = banner ? (
    <p role='alert' className='border-destructive rounded border p-3 text-sm'>
      {banner}
    </p>
  ) : null;

  return (
    <CalendarContext.Provider value={card}>
      <div className='grid min-w-0 gap-3' {...drop}>
        {!canEdit ? <p className='rounded border p-3 text-sm'>{READ_ONLY_TEXT}</p> : null}
        {opened ? null : alert}
        {children}
      </div>
      <AppointmentSheet
        item={opened}
        timeZone={timeZone}
        canEdit={canEdit}
        alert={alert}
        moveTo={moveTo}
        onClose={() => {
          setOpenId(null);
          setBanner(null);
        }}
        onDone={() => {
          setOpenId(null);
          router.refresh();
        }}
        statusAction={actions.statusAction}
        cancelAction={actions.cancelAction}
      />
    </CalendarContext.Provider>
  );
}

/** One appointment chip. A button, so Enter opens the detail sheet; draggable on wide screens. */
export function AppointmentCard({ item, label }: { item: InteractiveItem; label: string }) {
  const { canEdit, phone, open } = useCalendar();
  const draggable = canEdit && !phone && item.status === 'scheduled';
  return (
    <button
      type='button'
      className={cn(
        'focus-visible:ring-ring min-h-11 w-full min-w-0 rounded-md border border-l-4 p-1.5 text-left text-xs break-words focus-visible:ring-2 focus-visible:outline-none',
        KIND_CHIP[item.kind]
      )}
      data-appointment-id={item.id}
      data-status={item.status}
      data-kind={item.kind}
      draggable={draggable}
      title={canEdit ? undefined : READ_ONLY_TEXT}
      onClick={() => open(item.id)}
    >
      <span className='font-semibold tabular-nums'>{label}</span> · {nameOf(item)}
      {/* "Scheduled" is the normal case: said, not drawn, so a week column stays readable. */}
      <span className={item.status === 'scheduled' ? 'sr-only' : undefined}>
        {' · '}
        {STATUS_TEXT[item.status] ?? item.status}
      </span>
      <span className='sr-only'> · {KIND_LABEL[item.kind]}</span>
    </button>
  );
}
