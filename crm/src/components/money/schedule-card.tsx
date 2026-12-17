'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import { callApi } from './api-client';
import { longDate, usd } from './format';

export type MilestoneView = {
  id: string;
  label: string;
  amountMinor: number;
  triggerKind: string;
  triggerStageId: string | null;
  dueOn: string | null;
  status: string;
  triggerStageMissing: boolean;
};
export type ScheduleView = {
  id: string;
  status: string;
  totalMinor: number;
  milestones: MilestoneView[];
  sumMatches: boolean;
};
export type StageOption = { id: string; name: string };

const tone: Record<string, Tone> = {
  pending: 'neutral',
  due: 'attention',
  invoiced: 'attention',
  paid: 'gain',
  canceled: 'neutral'
};
const triggerText = (m: MilestoneView, stages: StageOption[]) =>
  m.triggerKind === 'on_accept'
    ? 'When the quote is accepted'
    : m.triggerKind === 'on_date'
      ? `On ${longDate(m.dueOn)}`
      : m.triggerKind === 'on_stage'
        ? m.triggerStageMissing
          ? 'Stage was deleted: pick a new one'
          : `When the job reaches ${stages.find((s) => s.id === m.triggerStageId)?.name ?? 'a stage'}`
        : 'When you mark it due';

/** Timeline of milestones with their status. A due milestone only drafts an invoice; nothing is sent. */
export function ScheduleCard({
  schedule,
  stages,
  canEdit
}: {
  schedule: ScheduleView;
  stages: StageOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  async function post(path: string) {
    setBusy(true);
    const res = await callApi(path, 'POST', {});
    setBusy(false);
    if (!res.ok) return setMsg(res.message);
    setMsg('');
    router.refresh();
  }
  return (
    <section aria-label='Payment schedule' className='grid gap-3'>
      <h2 className='text-lg font-medium'>
        Payment schedule{' '}
        <StatusPill tone={schedule.status === 'active' ? 'gain' : 'neutral'}>
          {schedule.status}
        </StatusPill>
      </h2>
      <ol className='grid gap-2'>
        {schedule.milestones.map((m) => (
          <li
            key={m.id}
            className='bg-card flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3'
          >
            <span className='min-w-0'>
              <span className='block font-medium'>{m.label}</span>
              <span className='text-muted-foreground block text-sm'>{triggerText(m, stages)}</span>
            </span>
            <span className='flex items-center gap-2'>
              <span>{usd(m.amountMinor)}</span>
              <StatusPill tone={tone[m.status] ?? 'neutral'}>
                {m.status === 'pending'
                  ? 'Pending'
                  : m.status === 'due'
                    ? 'Due'
                    : m.status === 'invoiced'
                      ? 'Invoiced'
                      : m.status === 'paid'
                        ? 'Paid'
                        : 'Canceled'}
              </StatusPill>
              {canEdit && schedule.status === 'active' && m.status === 'pending' ? (
                <Button
                  size='sm'
                  variant='outline'
                  className='min-h-11'
                  disabled={busy}
                  onClick={() => post(`/api/schedules/${schedule.id}/milestones/${m.id}/mark-due`)}
                >
                  Mark due
                </Button>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {!schedule.sumMatches ? (
        <p role='alert' className='text-alert text-sm'>
          Milestones do not add up to {usd(schedule.totalMinor)}.
        </p>
      ) : null}
      {canEdit && schedule.status === 'draft' ? (
        <Button
          className='min-h-11 justify-self-start'
          disabled={busy || !schedule.sumMatches}
          onClick={() => post(`/api/schedules/${schedule.id}/activate`)}
        >
          Activate schedule
        </Button>
      ) : null}
      {canEdit && schedule.status === 'active' ? (
        <Button
          className='min-h-11 justify-self-start'
          variant='outline'
          disabled={busy}
          onClick={() => post(`/api/schedules/${schedule.id}/cancel`)}
        >
          Cancel schedule
        </Button>
      ) : null}
      {msg ? (
        <p role='alert' className='text-alert text-sm'>
          {msg}
        </p>
      ) : null}
    </section>
  );
}

type Draft = {
  label: string;
  percent: string;
  triggerKind: 'on_accept' | 'on_stage' | 'on_date' | 'manual';
  stageId: string;
  dueOn: string;
};

/** Schedule editor: a live sum bar that turns red when the milestones do not add up to 100 percent. */
export function ScheduleEditor({
  quoteId,
  contactId,
  totalMinor,
  stages
}: {
  quoteId: string;
  contactId: string | null;
  totalMinor: number;
  stages: StageOption[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Draft[]>([
    { label: 'Deposit', percent: '30', triggerKind: 'on_accept', stageId: '', dueOn: '' },
    { label: 'Final payment', percent: '70', triggerKind: 'manual', stageId: '', dueOn: '' }
  ]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sum = useMemo(() => rows.reduce((s, r) => s + (Number(r.percent) || 0), 0), [rows]);
  const ok =
    Math.abs(sum - 100) < 0.001 &&
    rows.every(
      (r) =>
        r.label.trim() &&
        Number(r.percent) > 0 &&
        (r.triggerKind !== 'on_stage' || r.stageId) &&
        (r.triggerKind !== 'on_date' || r.dueOn)
    );
  const set = (i: number, p: Partial<Draft>) =>
    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...p } : r)));
  async function save() {
    setBusy(true);
    const res = await callApi('/api/schedules', 'POST', {
      quoteId,
      contactId,
      milestones: rows.map((r) => ({
        label: r.label.trim(),
        percent: Number(r.percent),
        triggerKind: r.triggerKind,
        triggerStageId: r.triggerKind === 'on_stage' ? r.stageId : null,
        dueOn: r.triggerKind === 'on_date' ? r.dueOn : null
      }))
    });
    setBusy(false);
    if (!res.ok) return setError(res.message);
    router.refresh();
  }
  return (
    <section aria-label='New payment schedule' className='grid gap-3'>
      <h2 className='text-lg font-medium'>Payment schedule</h2>
      <p className='text-muted-foreground text-sm'>
        No payment schedule. Add a deposit and milestones.
      </p>
      {rows.map((r, i) => (
        <div
          key={i}
          className='bg-card grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_6rem_12rem]'
        >
          <Input
            aria-label={`Milestone ${i + 1} label`}
            value={r.label}
            onChange={(e) => set(i, { label: e.target.value })}
          />
          <Input
            aria-label={`Milestone ${i + 1} percent`}
            inputMode='decimal'
            value={r.percent}
            onChange={(e) => set(i, { percent: e.target.value })}
          />
          <select
            aria-label={`Milestone ${i + 1} trigger`}
            className='border-input min-h-11 rounded-md border bg-transparent px-3'
            value={r.triggerKind}
            onChange={(e) => set(i, { triggerKind: e.target.value as Draft['triggerKind'] })}
          >
            <option value='on_accept'>When accepted</option>
            <option value='on_stage'>At a job stage</option>
            <option value='on_date'>On a date</option>
            <option value='manual'>I mark it due</option>
          </select>
          {r.triggerKind === 'on_stage' ? (
            <select
              aria-label={`Milestone ${i + 1} stage`}
              className='border-input min-h-11 rounded-md border bg-transparent px-3 sm:col-span-3'
              value={r.stageId}
              onChange={(e) => set(i, { stageId: e.target.value })}
            >
              <option value=''>Pick a stage</option>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : null}
          {r.triggerKind === 'on_date' ? (
            <Input
              aria-label={`Milestone ${i + 1} date`}
              type='date'
              className='sm:col-span-3'
              value={r.dueOn}
              onChange={(e) => set(i, { dueOn: e.target.value })}
            />
          ) : null}
        </div>
      ))}
      <Button
        type='button'
        variant='outline'
        className='min-h-11 justify-self-start'
        onClick={() =>
          setRows((c) => [
            ...c,
            { label: '', percent: '', triggerKind: 'manual', stageId: '', dueOn: '' }
          ])
        }
      >
        Add milestone
      </Button>
      <p
        aria-live='polite'
        className={Math.abs(sum - 100) < 0.001 ? 'text-sm' : 'text-alert text-sm'}
      >
        Milestones total {sum}% of 100% ({usd(totalMinor)})
      </p>
      {error ? (
        <p role='alert' className='text-alert text-sm'>
          {error}
        </p>
      ) : null}
      <Button className='min-h-11 justify-self-start' disabled={!ok || busy} onClick={save}>
        Save schedule
      </Button>
    </section>
  );
}
