'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeSlot, groupSlotsByDay, zoneDiffers } from './slots';

type Question = {
  id: string;
  label: string;
  type: 'short_text' | 'long_text' | 'choice' | 'yes_no';
  required: boolean;
  options?: string[];
};
export type FlowService = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  intakeQuestions: Question[];
};
export type FlowProps = {
  tenantSlug: string;
  /** SPEC-2-11 close-call link token, passed back to the API. */
  closeToken?: string;
  businessName: string;
  businessPhone: string | null;
  timezone: string;
  services: FlowService[];
  showPhone: boolean;
  requirePhone: boolean;
  smsConsentText: string;
  confirmationText: string | null;
  /** Fill and label colors already checked for 4.5:1 on the server. */
  buttonBg: string;
  buttonFg: string;
};

// A new heading mounts for each step; focusing it tells keyboard and screen reader users where they are.
const heading = (el: HTMLHeadingElement | null) => el?.focus();

type Phase = 'pick' | 'details' | 'done';
const HORIZON_DAYS = 14;
const inputClass = 'min-h-11 w-full rounded border border-input bg-background px-3 text-base';

export function BookingFlow(p: FlowProps) {
  const [service, setService] = useState<FlowService | null>(
    p.services.length === 1 ? p.services[0]! : null
  );
  const [slots, setSlots] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [dayIndex, setDayIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('pick');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [browserZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const key = useRef(crypto.randomUUID());

  const load = useCallback(async () => {
    if (!service) return;
    setSlots(null);
    setLoadError(false);
    const from = new Date();
    const to = new Date(from.getTime() + HORIZON_DAYS * 86_400_000);
    try {
      const res = await fetch(
        `/api/public/booking/slots?t=${encodeURIComponent(p.tenantSlug)}${p.closeToken ? `&l=${encodeURIComponent(p.closeToken)}` : ''}&service=${service.id}&from=${from.toISOString()}&to=${to.toISOString()}`
      );
      if (!res.ok) throw new Error('slots');
      setSlots(((await res.json()) as { slots: string[] }).slots);
      setDayIndex(0);
    } catch {
      setLoadError(true);
    }
  }, [service, p.tenantSlug]);
  useEffect(() => {
    // Loads when the service changes; setState happens after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const days = useMemo(
    () => (slots ? groupSlotsByDay(slots, p.timezone) : []),
    [slots, p.timezone]
  );
  const day = days[dayIndex];
  const callUs = p.businessPhone ? `Call ${p.businessPhone}.` : 'Please check back soon.';

  async function submit(form: HTMLFormElement) {
    if (!service || !picked) return;
    setBusy(true);
    setErrors({});
    setBanner(null);
    const data = new FormData(form);
    const answers: Record<string, string> = {};
    for (const q of service.intakeQuestions) answers[q.id] = String(data.get(`a_${q.id}`) ?? '');
    try {
      const res = await fetch('/api/public/booking/book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tenantSlug: p.tenantSlug,
          closeToken: p.closeToken,
          serviceId: service.id,
          startsAt: picked,
          idempotencyKey: key.current,
          name: String(data.get('name') ?? ''),
          phone: String(data.get('phone') ?? ''),
          email: String(data.get('email') ?? ''),
          answers,
          smsConsent: data.get('smsConsent') === 'on',
          website: String(data.get('website') ?? '')
        })
      });
      const json = (await res.json()) as {
        ok?: boolean;
        status?: string;
        errors?: Record<string, string>;
        nextSlots?: string[];
      };
      if (res.ok && json.ok) return setPhase('done');
      if (json.status === 'slot_taken') {
        setSlots(json.nextSlots ?? []);
        setPicked(null);
        setPhase('pick');
        setBanner('That time was just taken. Here are the next open times.');
        key.current = crypto.randomUUID();
        return;
      }
      if (json.status === 'invalid' && json.errors) return setErrors(json.errors);
      setBanner('Something went wrong. Your booking was not made. Try again or call us.');
    } catch {
      setBanner('Something went wrong. Your booking was not made. Try again or call us.');
    } finally {
      setBusy(false);
    }
  }

  const button = { backgroundColor: p.buttonBg, color: p.buttonFg } as const;
  const btn = 'min-h-11 min-w-11 rounded px-4 font-medium';

  if (phase === 'done' && picked && service) {
    const when = describeSlot(picked, p.timezone);
    return (
      <section aria-live='polite'>
        <h2 ref={heading} tabIndex={-1} className='text-xl font-semibold'>
          {`You're booked for ${when}.`}
        </h2>
        <p className='mt-2'>{p.confirmationText ?? 'Details are saved with your booking.'}</p>
      </section>
    );
  }

  return (
    <div className='grid gap-6'>
      {banner ? (
        <p role='alert' className='rounded border p-3'>
          {banner}
        </p>
      ) : null}
      {!service ? (
        <section aria-labelledby='svc-h'>
          <h2 id='svc-h' ref={heading} tabIndex={-1} className='text-lg font-semibold'>
            Choose a service
          </h2>
          <ul className='mt-3 grid gap-3'>
            {p.services.map((s) => (
              <li key={s.id}>
                <button
                  type='button'
                  onClick={() => setService(s)}
                  className='min-h-11 w-full rounded border p-3 text-left'
                >
                  <span className='font-medium'>{s.name}</span> · {s.durationMinutes} min
                  {s.description ? <span className='block text-sm'>{s.description}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : phase === 'pick' ? (
        <section aria-labelledby='time-h'>
          <h2 id='time-h' ref={heading} tabIndex={-1} className='text-lg font-semibold'>
            Pick a time for {service.name}
          </h2>
          {p.services.length > 1 ? (
            <button
              type='button'
              className='mt-1 min-h-11 underline'
              onClick={() => {
                setService(null);
                setPicked(null);
              }}
            >
              Change service
            </button>
          ) : null}
          {loadError ? (
            <p role='alert' className='mt-3'>
              Something went wrong. Your booking was not made. Try again or call us.{' '}
              <button type='button' className='min-h-11 underline' onClick={() => void load()}>
                Retry
              </button>
            </p>
          ) : slots === null ? (
            <p className='mt-3' role='status'>
              Finding open times.
            </p>
          ) : days.length === 0 ? (
            <p className='mt-3'>
              No open times in the next {HORIZON_DAYS} days. {callUs}
            </p>
          ) : (
            <>
              <p className='mt-2 text-sm'>Times are in {p.timezone.replace('_', ' ')} time.</p>
              <div role='group' aria-label='Day' className='mt-3 flex flex-wrap gap-2'>
                {days.map((d, i) => (
                  <button
                    key={d.date}
                    type='button'
                    aria-pressed={i === dayIndex}
                    onClick={() => setDayIndex(i)}
                    className={`${btn} border ${i === dayIndex ? 'font-bold underline' : ''}`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              <div
                role='group'
                aria-label={`Times on ${day?.label ?? ''}`}
                className='mt-3 flex flex-wrap gap-2'
              >
                {day?.slots.map((s) => (
                  <button
                    key={s.iso}
                    type='button'
                    aria-pressed={picked === s.iso}
                    onClick={() => setPicked(s.iso)}
                    className={`${btn} border ${picked === s.iso ? 'font-bold underline' : ''}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {picked ? (
                <div className='mt-4'>
                  <p>{describeSlot(picked, p.timezone)}</p>
                  {zoneDiffers(picked, p.timezone, browserZone) ? (
                    <p className='text-sm'>Your time: {describeSlot(picked, browserZone)}</p>
                  ) : null}
                  <button
                    type='button'
                    className={`${btn} mt-3`}
                    style={button}
                    onClick={() => setPhase('details')}
                  >
                    Continue
                  </button>
                </div>
              ) : null}
            </>
          )}
        </section>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
          noValidate
          className='grid gap-4'
        >
          <h2 ref={heading} tabIndex={-1} className='text-lg font-semibold'>
            Your details
          </h2>
          <p>
            {service.name}, {picked ? describeSlot(picked, p.timezone) : ''}{' '}
            <button type='button' className='min-h-11 underline' onClick={() => setPhase('pick')}>
              Change time
            </button>
          </p>
          <Field id='name' label='Name' error={errors.name} required>
            <input
              id='name'
              name='name'
              autoComplete='name'
              required
              className={inputClass}
              aria-describedby={errors.name ? 'name-err' : undefined}
            />
          </Field>
          {p.showPhone || p.requirePhone ? (
            <Field
              id='phone'
              label={p.requirePhone ? 'Phone' : 'Phone (optional if you give an email)'}
              error={errors.phone}
              required={p.requirePhone}
            >
              <input
                id='phone'
                name='phone'
                type='tel'
                autoComplete='tel'
                className={inputClass}
                aria-describedby={errors.phone ? 'phone-err' : undefined}
              />
            </Field>
          ) : null}
          <Field id='email' label='Email' error={errors.email}>
            <input
              id='email'
              name='email'
              type='email'
              autoComplete='email'
              className={inputClass}
              aria-describedby={errors.email ? 'email-err' : undefined}
            />
          </Field>
          {service.intakeQuestions.map((q) => (
            <Field
              key={q.id}
              id={`a_${q.id}`}
              label={q.label}
              error={errors[`answers.${q.id}`]}
              required={q.required}
            >
              {q.type === 'long_text' ? (
                <textarea
                  id={`a_${q.id}`}
                  name={`a_${q.id}`}
                  rows={3}
                  maxLength={2000}
                  className={`${inputClass} py-2`}
                />
              ) : q.type === 'choice' || q.type === 'yes_no' ? (
                <select id={`a_${q.id}`} name={`a_${q.id}`} className={inputClass} defaultValue=''>
                  <option value=''>Choose</option>
                  {(q.type === 'yes_no' ? ['yes', 'no'] : (q.options ?? [])).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={`a_${q.id}`}
                  name={`a_${q.id}`}
                  maxLength={2000}
                  className={inputClass}
                />
              )}
            </Field>
          ))}
          <div className='flex items-start gap-3'>
            <input id='smsConsent' name='smsConsent' type='checkbox' className='mt-1 size-6' />
            <label htmlFor='smsConsent'>{p.smsConsentText}</label>
          </div>
          {/* Honeypot: hidden from people and from assistive tech. */}
          <div aria-hidden='true' className='absolute -left-[9999px]'>
            <label htmlFor='website'>Website</label>
            <input id='website' name='website' tabIndex={-1} autoComplete='off' />
          </div>
          <button type='submit' disabled={busy} className={`${btn} sticky bottom-3`} style={button}>
            {busy ? 'Booking…' : 'Confirm booking'}
          </button>
        </form>
      )}
    </div>
  );
}

function Field(props: {
  id: string;
  label: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className='grid gap-1'>
      <label htmlFor={props.id}>
        {props.label}
        {props.required ? ' (required)' : ''}
      </label>
      {props.children}
      {props.error ? (
        <p id={`${props.id}-err`} className='text-sm text-destructive'>
          {props.error}
        </p>
      ) : null}
    </div>
  );
}
