'use client';

import { useState, useTransition } from 'react';
import { groupSlotsByDay } from './slots';

export type ManageResult =
  | { state: 'cancelled'; businessName: string }
  | { state: 'moved'; when: string }
  | { state: 'slot_taken' }
  | { state: 'invalid' }
  | { state: 'rate_limited' }
  | { state: 'error' };
export type SlotsResult = { ok: true; slots: string[] } | { ok: false };

type Props = {
  businessName: string;
  phone: string | null;
  timezone: string;
  serviceName: string | null;
  when: string;
  status: string;
  past: boolean;
  canChange: boolean;
  canReschedule: boolean;
  cancelAction: () => Promise<ManageResult>;
  rescheduleAction: (startsAtIso: string) => Promise<ManageResult>;
  slotsAction: () => Promise<SlotsResult>;
};

type Step = 'view' | 'confirm_cancel' | 'pick_time';
const big = 'min-h-12 w-full rounded-md px-4 text-base font-medium sm:w-auto';
const primary = `${big} bg-primary text-primary-foreground`;
const secondary = `${big} border border-input bg-background`;
// A new heading mounts for each step; focusing it tells keyboard and screen reader users where they are.
const heading = (el: HTMLHeadingElement | null) => el?.focus();

/** SPEC-2-03 manage page body. Single column with large buttons at every width. */
export function ManageView(p: Props) {
  const [step, setStep] = useState<Step>('view');
  const [done, setDone] = useState<ManageResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const call = p.phone ? `call ${p.phone}` : 'call the business';

  const fail = (r: ManageResult) => {
    if (r.state === 'slot_taken') return 'That time was just taken. Pick another time.';
    if (r.state === 'rate_limited') return 'Too many changes from this link. Try again in an hour.';
    if (r.state === 'invalid')
      return `This link no longer works. To change your appointment, ${call}.`;
    return 'We could not complete that. Your appointment was not changed.';
  };
  const run = (fn: () => Promise<ManageResult>) =>
    start(async () => {
      setNotice(null);
      try {
        const r = await fn();
        if (r.state === 'cancelled' || r.state === 'moved') setDone(r);
        else {
          setNotice(fail(r));
          if (r.state === 'slot_taken') void loadSlots();
        }
      } catch {
        setNotice(fail({ state: 'error' }));
      }
    });
  async function loadSlots() {
    setSlots(null);
    setPicked(null);
    const r = await p.slotsAction().catch(() => ({ ok: false }) as SlotsResult);
    if (r.ok) setSlots(r.slots);
    else {
      setSlots([]);
      setNotice(`We couldn't load times. Try again or ${call}.`);
    }
  }

  if (done?.state === 'cancelled') {
    return (
      <section className='grid gap-3' aria-live='polite'>
        <h2 ref={heading} tabIndex={-1} className='text-xl font-semibold'>
          Your appointment is cancelled.
        </h2>
        <p>{done.businessName} has been told.</p>
      </section>
    );
  }
  if (done?.state === 'moved') {
    return (
      <section className='grid gap-3' aria-live='polite'>
        <h2 ref={heading} tabIndex={-1} className='text-xl font-semibold'>
          You&apos;re now booked for {done.when}.
        </h2>
        <p>
          A new confirmation is on its way. This link stops working; the new message has a fresh
          one.
        </p>
      </section>
    );
  }

  const days = slots ? groupSlotsByDay(slots, p.timezone) : [];
  return (
    <section className='grid gap-4'>
      <dl className='grid gap-2'>
        {p.serviceName ? (
          <div>
            <dt className='text-sm text-muted-foreground'>Service</dt>
            <dd className='text-lg'>{p.serviceName}</dd>
          </div>
        ) : null}
        <div>
          <dt className='text-sm text-muted-foreground'>When</dt>
          <dd className='text-lg'>{p.when}</dd>
        </div>
      </dl>
      {notice ? (
        <p role='alert' className='rounded-md border border-destructive p-3'>
          {notice}
        </p>
      ) : null}
      {p.status === 'cancelled' ? (
        <p>This appointment is cancelled.</p>
      ) : p.past ? (
        <p>This appointment has passed.</p>
      ) : !p.canChange ? (
        <p>To change this appointment, {call}.</p>
      ) : step === 'view' ? (
        <div className='flex flex-col gap-3 sm:flex-row'>
          {p.canReschedule ? (
            <button
              type='button'
              className={primary}
              onClick={() => {
                setStep('pick_time');
                void loadSlots();
              }}
            >
              Reschedule
            </button>
          ) : null}
          <button type='button' className={secondary} onClick={() => setStep('confirm_cancel')}>
            Cancel appointment
          </button>
          {!p.canReschedule ? <p>To move it to another time, {call}.</p> : null}
        </div>
      ) : step === 'confirm_cancel' ? (
        <div className='grid gap-3'>
          <h2 ref={heading} tabIndex={-1} className='text-xl font-semibold'>
            Cancel this appointment?
          </h2>
          <div className='flex flex-col gap-3 sm:flex-row'>
            <button
              type='button'
              className={primary}
              disabled={pending}
              onClick={() => run(p.cancelAction)}
            >
              {pending ? 'Cancelling…' : 'Yes, cancel it'}
            </button>
            <button type='button' className={secondary} onClick={() => setStep('view')}>
              Keep my appointment
            </button>
          </div>
        </div>
      ) : (
        <form
          className='grid gap-3'
          onSubmit={(e) => {
            e.preventDefault();
            if (picked) run(() => p.rescheduleAction(picked));
          }}
        >
          <h2 ref={heading} tabIndex={-1} className='text-xl font-semibold'>
            Pick a new time
          </h2>
          {slots === null ? (
            <p aria-live='polite'>Loading times…</p>
          ) : days.length === 0 ? (
            <p>No open times in the next two weeks. To find another time, {call}.</p>
          ) : (
            days.map((d) => (
              <fieldset key={d.date} className='grid gap-2'>
                <legend className='font-medium'>{d.label}</legend>
                <div className='flex flex-wrap gap-2'>
                  {d.slots.map((s) => (
                    <label
                      key={s.iso}
                      className='flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input px-3 has-[:checked]:border-primary'
                    >
                      <input
                        type='radio'
                        name='startsAt'
                        value={s.iso}
                        checked={picked === s.iso}
                        onChange={() => setPicked(s.iso)}
                      />
                      {s.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))
          )}
          <div className='flex flex-col gap-3 sm:flex-row'>
            <button type='submit' className={primary} disabled={!picked || pending}>
              {pending ? 'Moving…' : 'Move to this time'}
            </button>
            <button type='button' className={secondary} onClick={() => setStep('view')}>
              Back
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
