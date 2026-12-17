'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SettingsResult } from '@/app/dashboard/settings/booking/actions';

// SPEC-2-01 section 10: Booking settings. Tabs Services, Resources, Hours and exceptions, plus the
// reminder schedule from SPEC-2-03. On a phone the tabs become a select. Owners edit; everyone else
// (and View as client) reads with the permission note.

export type ServiceRow = {
  id: string;
  slug: string;
  name: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  slotStepMinutes: number;
  minNoticeMinutes: number;
  maxHorizonDays: number;
  public: boolean;
  active: boolean;
  resourceIds: string[];
};
export type ResourceRow = {
  id: string;
  name: string;
  kind: string;
  active: boolean;
  rules: { weekday: number; startTime: string; endTime: string }[];
};
export type ExceptionRow = {
  id: string;
  resourceId: string | null;
  onDate: string;
  kind: 'closed' | 'custom';
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
};
export type ReminderSettings = { confirmationEnabled: boolean; offsetsMinutes: number[] };

type Actions = {
  createService: (body: unknown) => Promise<SettingsResult>;
  updateService: (id: string, body: unknown) => Promise<SettingsResult>;
  createResource: (body: unknown) => Promise<SettingsResult>;
  updateResource: (id: string, body: unknown) => Promise<SettingsResult>;
  saveRules: (resourceId: string, body: unknown) => Promise<SettingsResult>;
  createException: (body: unknown) => Promise<SettingsResult>;
  deleteException: (id: string) => Promise<SettingsResult>;
  saveReminders: (body: unknown) => Promise<SettingsResult>;
};

type Props = {
  canEdit: boolean;
  services: ServiceRow[];
  resources: ResourceRow[];
  exceptions: ExceptionRow[];
  reminders: ReminderSettings;
  actions: Actions;
};

const TABS = [
  { key: 'services', label: 'Services' },
  { key: 'resources', label: 'Resources' },
  { key: 'hours', label: 'Hours and exceptions' },
  { key: 'reminders', label: 'Reminders' }
] as const;
type Tab = (typeof TABS)[number]['key'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const NO_PERMISSION_TEXT = 'Ask an owner or manager to change booking settings.';

const FIELD_TEXT: Record<string, string> = {
  in_use: 'Already in use.',
  end_before_start: 'The end time must be after the start time.',
  times_do_not_match_kind: 'A closed day has no times; custom hours need a start and an end.',
  not_found: 'That no longer exists.'
};
function describe(r: Extract<SettingsResult, { ok: false }>) {
  const fields = Object.entries(r.fieldErrors ?? {}).map(
    ([k, v]) => `${k}: ${v.map((c) => FIELD_TEXT[c] ?? c).join(' ')}`
  );
  return [r.message, ...fields].join(' ');
}
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'service';

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = (fn: () => Promise<SettingsResult>, done: string, after?: () => void) =>
    start(async () => {
      setMsg(null);
      const r = await fn().catch(
        () => ({ ok: false, message: 'We could not save that. Nothing was changed.' }) as const
      );
      if (r.ok) {
        setMsg({ ok: true, text: done });
        after?.();
        router.refresh();
      } else setMsg({ ok: false, text: describe(r) });
    });
  const status = msg ? (
    <p
      role={msg.ok ? 'status' : 'alert'}
      className={msg.ok ? 'text-sm' : 'text-destructive text-sm'}
    >
      {msg.text}
    </p>
  ) : null;
  return { pending, save, status };
}

export function BookingSettings(p: Props) {
  const [tab, setTab] = useState<Tab>('services');
  return (
    <div className='grid max-w-4xl gap-6'>
      {!p.canEdit ? (
        <p role='status' className='bg-card rounded-lg border p-3 text-sm'>
          {NO_PERMISSION_TEXT}
        </p>
      ) : null}
      <div className='sm:hidden'>
        <Label htmlFor='booking-settings-section'>Section</Label>
        <select
          id='booking-settings-section'
          className='border-input bg-background mt-1 min-h-11 w-full rounded-md border px-3'
          value={tab}
          onChange={(e) => setTab(e.target.value as Tab)}
        >
          {TABS.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
      </div>
      <div role='tablist' aria-label='Booking settings' className='hidden gap-2 border-b sm:flex'>
        {TABS.map((t) => (
          <button
            key={t.key}
            type='button'
            role='tab'
            id={`tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`panel-${t.key}`}
            className={`min-h-11 border-b-2 px-3 text-sm font-medium ${
              tab === t.key ? 'border-primary' : 'text-muted-foreground border-transparent'
            }`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <section id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} role='tabpanel'>
        {tab === 'services' ? <Services {...p} /> : null}
        {tab === 'resources' ? <Resources {...p} /> : null}
        {tab === 'hours' ? <Exceptions {...p} /> : null}
        {tab === 'reminders' ? <Reminders {...p} /> : null}
      </section>
    </div>
  );
}

function NumberField(props: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <div className='grid gap-1'>
      <Label htmlFor={props.id}>{props.label}</Label>
      <Input
        id={props.id}
        type='number'
        inputMode='numeric'
        min={props.min}
        max={props.max}
        value={Number.isFinite(props.value) ? props.value : ''}
        disabled={props.disabled}
        onChange={(e) => props.onChange(Number.parseInt(e.target.value, 10))}
      />
    </div>
  );
}

function Check(props: {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label htmlFor={props.id} className='flex min-h-11 items-center gap-2 text-sm'>
      <input
        id={props.id}
        type='checkbox'
        className='size-5'
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  );
}

// ---------- services

function Services({ canEdit, services, resources, actions }: Props) {
  const [name, setName] = useState('');
  const [duration, setDuration] = useState(60);
  const { pending, save, status } = useSave();
  return (
    <div className='grid gap-4'>
      {services.length === 0 ? (
        <p className='text-muted-foreground text-sm'>
          No services yet. Add the first thing customers can book, such as an estimate visit.
        </p>
      ) : (
        <ul className='grid gap-4' aria-label='Services'>
          {services.map((s) => (
            <ServiceEditor
              key={s.id}
              service={s}
              resources={resources}
              canEdit={canEdit}
              actions={actions}
            />
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className='bg-card grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end'
          onSubmit={(e) => {
            e.preventDefault();
            save(
              () => actions.createService({ name, slug: slugify(name), durationMinutes: duration }),
              'Service added.',
              () => setName('')
            );
          }}
        >
          <div className='grid gap-1'>
            <Label htmlFor='new-service-name'>New service name</Label>
            <Input
              id='new-service-name'
              value={name}
              maxLength={120}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <NumberField
            id='new-service-duration'
            label='Length in minutes'
            value={duration}
            min={5}
            max={1440}
            disabled={false}
            onChange={setDuration}
          />
          <Button type='submit' disabled={pending || !name.trim()}>
            Add service
          </Button>
          <div className='sm:col-span-3'>{status}</div>
        </form>
      ) : null}
    </div>
  );
}

function ServiceEditor({
  service,
  resources,
  canEdit,
  actions
}: {
  service: ServiceRow;
  resources: ResourceRow[];
  canEdit: boolean;
  actions: Actions;
}) {
  const [v, setV] = useState(service);
  const { pending, save, status } = useSave();
  const set = <K extends keyof ServiceRow>(k: K, val: ServiceRow[K]) =>
    setV((o) => ({ ...o, [k]: val }));
  const id = (k: string) => `svc-${service.id}-${k}`;
  const off = !canEdit || pending;
  return (
    <li className='bg-card rounded-lg border p-4'>
      <form
        className='grid gap-3'
        aria-label={`Service ${service.name}`}
        onSubmit={(e) => {
          e.preventDefault();
          save(
            () =>
              actions.updateService(service.id, {
                name: v.name,
                durationMinutes: v.durationMinutes,
                bufferBeforeMinutes: v.bufferBeforeMinutes,
                bufferAfterMinutes: v.bufferAfterMinutes,
                slotStepMinutes: v.slotStepMinutes,
                minNoticeMinutes: v.minNoticeMinutes,
                maxHorizonDays: v.maxHorizonDays,
                public: v.public,
                active: v.active,
                resourceIds: v.resourceIds
              }),
            'Service saved.'
          );
        }}
      >
        <div className='grid gap-1'>
          <Label htmlFor={id('name')}>Name</Label>
          <Input
            id={id('name')}
            value={v.name}
            maxLength={120}
            disabled={off}
            onChange={(e) => set('name', e.target.value)}
          />
        </div>
        <div className='grid gap-3 sm:grid-cols-3'>
          <NumberField
            id={id('duration')}
            label='Length in minutes'
            value={v.durationMinutes}
            min={5}
            max={1440}
            disabled={off}
            onChange={(n) => set('durationMinutes', n)}
          />
          <NumberField
            id={id('before')}
            label='Buffer before, minutes'
            value={v.bufferBeforeMinutes}
            min={0}
            max={240}
            disabled={off}
            onChange={(n) => set('bufferBeforeMinutes', n)}
          />
          <NumberField
            id={id('after')}
            label='Buffer after, minutes'
            value={v.bufferAfterMinutes}
            min={0}
            max={240}
            disabled={off}
            onChange={(n) => set('bufferAfterMinutes', n)}
          />
          <NumberField
            id={id('step')}
            label='Start times every, minutes'
            value={v.slotStepMinutes}
            min={5}
            max={240}
            disabled={off}
            onChange={(n) => set('slotStepMinutes', n)}
          />
          <NumberField
            id={id('notice')}
            label='Minimum notice, minutes'
            value={v.minNoticeMinutes}
            min={0}
            max={525600}
            disabled={off}
            onChange={(n) => set('minNoticeMinutes', n)}
          />
          <NumberField
            id={id('horizon')}
            label='Book up to, days ahead'
            value={v.maxHorizonDays}
            min={1}
            max={365}
            disabled={off}
            onChange={(n) => set('maxHorizonDays', n)}
          />
        </div>
        <div className='flex flex-wrap gap-x-6'>
          <Check
            id={id('public')}
            label='Show on the booking page'
            checked={v.public}
            disabled={off}
            onChange={(b) => set('public', b)}
          />
          <Check
            id={id('active')}
            label='Active'
            checked={v.active}
            disabled={off}
            onChange={(b) => set('active', b)}
          />
        </div>
        {resources.length ? (
          <fieldset className='grid gap-1'>
            <legend className='text-sm font-medium'>
              Who or what does it (none ticked means any)
            </legend>
            <div className='flex flex-wrap gap-x-6'>
              {resources.map((r) => (
                <Check
                  key={r.id}
                  id={id(`res-${r.id}`)}
                  label={r.name}
                  checked={v.resourceIds.includes(r.id)}
                  disabled={off}
                  onChange={(b) =>
                    set(
                      'resourceIds',
                      b ? [...v.resourceIds, r.id] : v.resourceIds.filter((x) => x !== r.id)
                    )
                  }
                />
              ))}
            </div>
          </fieldset>
        ) : null}
        {canEdit ? (
          <div>
            <Button type='submit' disabled={pending}>
              Save service
            </Button>
          </div>
        ) : null}
        {status}
      </form>
    </li>
  );
}

// ---------- resources and weekly hours

function Resources({ canEdit, resources, actions }: Props) {
  const [name, setName] = useState('');
  const { pending, save, status } = useSave();
  return (
    <div className='grid gap-4'>
      {resources.length === 0 ? (
        <p className='text-muted-foreground text-sm'>No resources yet.</p>
      ) : (
        <ul className='grid gap-4' aria-label='Resources'>
          {resources.map((r) => (
            <ResourceEditor key={r.id} resource={r} canEdit={canEdit} actions={actions} />
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className='bg-card grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_auto] sm:items-end'
          onSubmit={(e) => {
            e.preventDefault();
            save(
              () => actions.createResource({ name, kind: 'staff' }),
              'Resource added.',
              () => setName('')
            );
          }}
        >
          <div className='grid gap-1'>
            <Label htmlFor='new-resource-name'>New person, crew or room</Label>
            <Input
              id='new-resource-name'
              value={name}
              maxLength={120}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type='submit' disabled={pending || !name.trim()}>
            Add resource
          </Button>
          <div className='sm:col-span-2'>{status}</div>
        </form>
      ) : null}
    </div>
  );
}

type DayRule = { on: boolean; start: string; end: string };
function ResourceEditor({
  resource,
  canEdit,
  actions
}: {
  resource: ResourceRow;
  canEdit: boolean;
  actions: Actions;
}) {
  const [name, setName] = useState(resource.name);
  const [active, setActive] = useState(resource.active);
  const [days, setDays] = useState<DayRule[]>(() =>
    WEEKDAYS.map((_, i) => {
      const r = resource.rules.find((x) => x.weekday === i + 1);
      return r
        ? { on: true, start: r.startTime, end: r.endTime }
        : { on: false, start: '09:00', end: '17:00' };
    })
  );
  const details = useSave();
  const hours = useSave();
  const off = !canEdit;
  const id = (k: string) => `res-${resource.id}-${k}`;
  const setDay = (i: number, patch: Partial<DayRule>) =>
    setDays((d) => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <li className='bg-card grid gap-4 rounded-lg border p-4'>
      <form
        className='grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end'
        aria-label={`Resource ${resource.name}`}
        onSubmit={(e) => {
          e.preventDefault();
          details.save(() => actions.updateResource(resource.id, { name, active }), 'Saved.');
        }}
      >
        <div className='grid gap-1'>
          <Label htmlFor={id('name')}>Name</Label>
          <Input
            id={id('name')}
            value={name}
            maxLength={120}
            disabled={off || details.pending}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Check
          id={id('active')}
          label='Active'
          checked={active}
          disabled={off || details.pending}
          onChange={setActive}
        />
        {canEdit ? (
          <Button type='submit' disabled={details.pending}>
            Save
          </Button>
        ) : null}
        <div className='sm:col-span-3'>{details.status}</div>
      </form>
      <form
        className='grid gap-2'
        onSubmit={(e) => {
          e.preventDefault();
          hours.save(
            () =>
              actions.saveRules(resource.id, {
                rules: days.flatMap((d, i) =>
                  d.on ? [{ weekday: i + 1, startTime: d.start, endTime: d.end }] : []
                )
              }),
            'Weekly hours saved.'
          );
        }}
      >
        <fieldset className='grid gap-2'>
          <legend className='text-sm font-medium'>
            Weekly hours (none set means the business hours apply)
          </legend>
          {WEEKDAYS.map((day, i) => (
            <div key={day} className='grid grid-cols-[8rem_1fr_1fr] items-end gap-2'>
              <Check
                id={id(`on-${i}`)}
                label={day}
                checked={days[i]!.on}
                disabled={off}
                onChange={(b) => setDay(i, { on: b })}
              />
              <div className='grid gap-1'>
                <Label htmlFor={id(`start-${i}`)}>{day} start</Label>
                <Input
                  id={id(`start-${i}`)}
                  type='time'
                  step={900}
                  value={days[i]!.start}
                  disabled={off || !days[i]!.on}
                  onChange={(e) => setDay(i, { start: e.target.value })}
                />
              </div>
              <div className='grid gap-1'>
                <Label htmlFor={id(`end-${i}`)}>{day} end</Label>
                <Input
                  id={id(`end-${i}`)}
                  type='time'
                  step={900}
                  value={days[i]!.end}
                  disabled={off || !days[i]!.on}
                  onChange={(e) => setDay(i, { end: e.target.value })}
                />
              </div>
            </div>
          ))}
        </fieldset>
        {canEdit ? (
          <div>
            <Button type='submit' disabled={hours.pending}>
              Save weekly hours
            </Button>
          </div>
        ) : null}
        {hours.status}
      </form>
    </li>
  );
}

// ---------- days off and custom hours

function Exceptions({ canEdit, exceptions, resources, actions }: Props) {
  const [onDate, setOnDate] = useState('');
  const [kind, setKind] = useState<'closed' | 'custom'>('closed');
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('12:00');
  const [reason, setReason] = useState('');
  const [resourceId, setResourceId] = useState('');
  const add = useSave();
  const remove = useSave();
  const nameOf = (rid: string | null) =>
    rid ? (resources.find((r) => r.id === rid)?.name ?? 'One resource') : 'Everyone';
  return (
    <div className='grid gap-4'>
      {exceptions.length === 0 ? (
        <p className='text-muted-foreground text-sm'>No days off. Add holidays or closures here.</p>
      ) : (
        <ul className='grid gap-2' aria-label='Days off and custom hours'>
          {exceptions.map((x) => (
            <li
              key={x.id}
              className='bg-card flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm'
            >
              <span>
                {x.onDate} · {nameOf(x.resourceId)} ·{' '}
                {x.kind === 'closed'
                  ? 'Closed'
                  : `Open ${x.startTime?.slice(0, 5)} to ${x.endTime?.slice(0, 5)}`}
                {x.reason ? ` · ${x.reason}` : ''}
              </span>
              {canEdit ? (
                <Button
                  type='button'
                  variant='outline'
                  disabled={remove.pending}
                  onClick={() => remove.save(() => actions.deleteException(x.id), 'Removed.')}
                  aria-label={`Remove ${x.onDate}`}
                >
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {remove.status}
      {canEdit ? (
        <form
          className='bg-card grid gap-3 rounded-lg border p-4 sm:grid-cols-2'
          onSubmit={(e) => {
            e.preventDefault();
            add.save(
              () =>
                actions.createException({
                  onDate,
                  kind,
                  resourceId: resourceId || null,
                  reason: reason.trim() || null,
                  ...(kind === 'custom' ? { startTime: start, endTime: end } : {})
                }),
              'Day added.',
              () => setReason('')
            );
          }}
        >
          <div className='grid gap-1'>
            <Label htmlFor='exc-date'>Date</Label>
            <Input
              id='exc-date'
              type='date'
              required
              value={onDate}
              onChange={(e) => setOnDate(e.target.value)}
            />
          </div>
          <div className='grid gap-1'>
            <Label htmlFor='exc-who'>Applies to</Label>
            <select
              id='exc-who'
              className='border-input bg-background min-h-11 rounded-md border px-3'
              value={resourceId}
              onChange={(e) => setResourceId(e.target.value)}
            >
              <option value=''>Everyone</option>
              {resources.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div className='grid gap-1'>
            <Label htmlFor='exc-kind'>Kind</Label>
            <select
              id='exc-kind'
              className='border-input bg-background min-h-11 rounded-md border px-3'
              value={kind}
              onChange={(e) => setKind(e.target.value as 'closed' | 'custom')}
            >
              <option value='closed'>Closed all day</option>
              <option value='custom'>Different hours</option>
            </select>
          </div>
          <div className='grid gap-1'>
            <Label htmlFor='exc-reason'>Reason (optional)</Label>
            <Input
              id='exc-reason'
              value={reason}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          {kind === 'custom' ? (
            <>
              <div className='grid gap-1'>
                <Label htmlFor='exc-start'>Opens</Label>
                <Input
                  id='exc-start'
                  type='time'
                  step={900}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </div>
              <div className='grid gap-1'>
                <Label htmlFor='exc-end'>Closes</Label>
                <Input
                  id='exc-end'
                  type='time'
                  step={900}
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </div>
            </>
          ) : null}
          <div className='sm:col-span-2'>
            <Button type='submit' disabled={add.pending || !onDate}>
              Add day
            </Button>
          </div>
          <div className='sm:col-span-2'>{add.status}</div>
        </form>
      ) : null}
    </div>
  );
}

// ---------- reminder schedule (SPEC-2-03)

const OFFSET_CHOICES = [
  { minutes: 2880, label: '2 days before' },
  { minutes: 1440, label: '1 day before' },
  { minutes: 120, label: '2 hours before' },
  { minutes: 60, label: '1 hour before' }
];
function Reminders({ canEdit, reminders, actions }: Props) {
  const [confirm, setConfirm] = useState(reminders.confirmationEnabled);
  const [offsets, setOffsets] = useState(reminders.offsetsMinutes);
  const { pending, save, status } = useSave();
  const off = !canEdit || pending;
  return (
    <form
      className='bg-card grid gap-3 rounded-lg border p-4'
      onSubmit={(e) => {
        e.preventDefault();
        save(
          () => actions.saveReminders({ confirmationEnabled: confirm, offsetsMinutes: offsets }),
          'Reminder schedule saved.'
        );
      }}
    >
      <Check
        id='rem-confirm'
        label='Send a confirmation when an appointment is booked'
        checked={confirm}
        disabled={off}
        onChange={setConfirm}
      />
      <fieldset className='grid gap-1'>
        <legend className='text-sm font-medium'>Reminders (up to four)</legend>
        {OFFSET_CHOICES.map((o) => (
          <Check
            key={o.minutes}
            id={`rem-${o.minutes}`}
            label={o.label}
            checked={offsets.includes(o.minutes)}
            disabled={off || (!offsets.includes(o.minutes) && offsets.length >= 4)}
            onChange={(b) =>
              setOffsets((x) => (b ? [...x, o.minutes] : x.filter((m) => m !== o.minutes)))
            }
          />
        ))}
      </fieldset>
      <p className='text-muted-foreground text-sm'>
        Messages only go out with the customer&apos;s consent and outside quiet hours.
      </p>
      {canEdit ? (
        <div>
          <Button type='submit' disabled={pending}>
            Save reminders
          </Button>
        </div>
      ) : null}
      {status}
    </form>
  );
}
