'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { LinkOption } from '@/server/command-center/link-options';
import type { TemplateView } from '@/server/command-center/types';
import { createTemplateAction, deleteTemplateAction, updateTemplateAction } from '../actions';
import { TaskFields, bodyOf, draftOf, emptyDraft, type TaskDraft } from '../fields';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Show Monday first.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

type Rule = { cadence: TemplateView['cadence']; weekdays: number[]; monthDay: number };
const defaultRule: Rule = { cadence: 'daily', weekdays: [1], monthDay: 1 };

export function describeRule(t: Pick<TemplateView, 'cadence' | 'weekdays' | 'monthDay'>): string {
  if (t.cadence === 'daily') return 'Every day';
  if (t.cadence === 'weekly')
    return `Every ${DAY_ORDER.filter((d) => t.weekdays.includes(d))
      .map((d) => DAYS[d])
      .join(', ')}`;
  return `Monthly on day ${t.monthDay}`;
}

export function RepeatingPanel({
  templates,
  linkOptions
}: {
  templates: TemplateView[];
  linkOptions: LinkOption[];
}) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [adding, setAdding] = useState(false);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    startTransition(async () => {
      const result = await fn();
      setMessage(result.ok ? '' : (result.message ?? 'That did not work.'));
      router.refresh();
    });

  return (
    <section className='cc-card' aria-labelledby='cc-repeat-title'>
      <header>
        <h2 id='cc-repeat-title'>
          Repeating tasks<span className='cc-count'>{templates.length}</span>
        </h2>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          aria-expanded={adding}
          onClick={() => setAdding((v) => !v)}
        >
          {adding ? 'Close' : 'Add repeating task'}
        </button>
      </header>
      <p className='cc-muted' style={{ margin: 0, padding: '0.5rem 1rem' }}>
        Each one refills at the start of its period in America/Chicago time: a day, a
        Monday-to-Sunday week, or a month. Anything unfinished carries over and shows as overdue.
      </p>
      {message ? (
        <p className='cc-error' role='alert' style={{ margin: '0 0.75rem 0.5rem' }}>
          {message}
        </p>
      ) : null}
      {adding ? (
        <TemplateForm
          options={linkOptions}
          busy={pending}
          idPrefix='new-template'
          submitLabel='Add repeating task'
          onCancel={() => setAdding(false)}
          onSubmit={(body) =>
            run(async () => {
              const result = await createTemplateAction(body);
              if (result.ok) setAdding(false);
              return result;
            })
          }
        />
      ) : null}
      {templates.length === 0 ? (
        <p className='cc-empty'>No repeating tasks yet.</p>
      ) : (
        <ul className='cc-rows'>
          {templates.map((t) => (
            <TemplateRow key={t.id} t={t} options={linkOptions} busy={pending} run={run} />
          ))}
        </ul>
      )}
    </section>
  );
}

function TemplateRow({
  t,
  options,
  busy,
  run
}: {
  t: TemplateView;
  options: LinkOption[];
  busy: boolean;
  run: (fn: () => Promise<{ ok: boolean; message?: string }>) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <li style={{ borderBottom: '1px solid var(--ds-border-light)' }}>
        <TemplateForm
          template={t}
          options={options}
          busy={busy}
          idPrefix={`tpl-${t.id}`}
          submitLabel='Save'
          onCancel={() => setEditing(false)}
          onSubmit={(body) =>
            run(async () => {
              const result = await updateTemplateAction(t.id, body);
              if (result.ok) setEditing(false);
              return result;
            })
          }
        />
      </li>
    );
  return (
    <li className='cc-row' style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
      <div style={{ minWidth: 0 }}>
        <div className='cc-title'>{t.title}</div>
        <div className='cc-meta'>
          <span className='cc-tag' data-tone='blue'>
            {describeRule(t)}
          </span>
          {!t.active ? <span className='cc-tag'>Paused</span> : null}
          <span className='cc-tag' data-tone={t.owner.kind === 'agent' ? 'purple' : 'gray'}>
            {t.owner.kind === 'agent' ? `Agent: ${t.owner.agent}` : 'Me'}
          </span>
          {t.priority !== 'normal' ? (
            <span
              className='cc-tag'
              data-tone={t.priority === 'low' ? 'gray' : t.priority === 'high' ? 'orange' : 'red'}
            >
              {t.priority[0]!.toUpperCase() + t.priority.slice(1)}
            </span>
          ) : null}
          {t.link ? (
            <span className='cc-tag' data-tone='blue'>
              {t.link.kind === 'client' ? 'Client' : 'Lead'}: {t.link.label}
            </span>
          ) : null}
        </div>
      </div>
      <div className='cc-actions'>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          disabled={busy}
          onClick={() => run(() => updateTemplateAction(t.id, { active: !t.active }))}
        >
          {t.active ? 'Pause' : 'Resume'}
        </button>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          onClick={() => setEditing(true)}
        >
          Edit
        </button>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          disabled={busy}
          onClick={() => {
            if (window.confirm('Stop this repeating task? Copies already made stay in your lists.'))
              run(() => deleteTemplateAction(t.id));
          }}
        >
          Stop
        </button>
      </div>
    </li>
  );
}

function TemplateForm({
  template,
  options,
  busy,
  idPrefix,
  submitLabel,
  onSubmit,
  onCancel
}: {
  template?: TemplateView;
  options: LinkOption[];
  busy: boolean;
  idPrefix: string;
  submitLabel: string;
  onSubmit: (body: unknown) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<TaskDraft>(() =>
    template ? draftOf({ ...template, dueOn: null }) : emptyDraft
  );
  const [rule, setRule] = useState<Rule>(
    template
      ? { cadence: template.cadence, weekdays: template.weekdays, monthDay: template.monthDay ?? 1 }
      : defaultRule
  );
  const toggleDay = (d: number) =>
    setRule((r) => ({
      ...r,
      weekdays: r.weekdays.includes(d) ? r.weekdays.filter((x) => x !== d) : [...r.weekdays, d]
    }));
  const invalid = !draft.title.trim() || (rule.cadence === 'weekly' && rule.weekdays.length === 0);
  return (
    <form
      className='cc-form'
      onSubmit={(e) => {
        e.preventDefault();
        const { title, notes, priority, owner, link } = bodyOf(draft, options);
        onSubmit({
          title,
          notes,
          priority,
          owner,
          link,
          cadence: rule.cadence,
          weekdays: rule.cadence === 'weekly' ? rule.weekdays : [],
          monthDay: rule.cadence === 'monthly' ? rule.monthDay : null
        });
      }}
    >
      <TaskFields
        draft={draft}
        onChange={setDraft}
        options={options}
        idPrefix={idPrefix}
        withDue={false}
        currentLink={template?.link}
      />
      <label className='cc-label' htmlFor={`${idPrefix}-cadence`}>
        Repeats
        <select
          id={`${idPrefix}-cadence`}
          className='cc-input'
          value={rule.cadence}
          onChange={(e) => setRule({ ...rule, cadence: e.target.value as Rule['cadence'] })}
        >
          <option value='daily'>Daily</option>
          <option value='weekly'>Weekly, on chosen weekdays</option>
          <option value='monthly'>Monthly, on a chosen day</option>
        </select>
      </label>
      {rule.cadence === 'weekly' ? (
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className='cc-label' style={{ marginBottom: '0.25rem' }}>
            Weekdays
          </legend>
          <div className='cc-weekdays'>
            {DAY_ORDER.map((d) => (
              <label key={d}>
                <input
                  type='checkbox'
                  checked={rule.weekdays.includes(d)}
                  onChange={() => toggleDay(d)}
                />
                {DAYS[d]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {rule.cadence === 'monthly' ? (
        <label className='cc-label' htmlFor={`${idPrefix}-monthday`}>
          Day of the month (a short month uses its last day)
          <input
            id={`${idPrefix}-monthday`}
            type='number'
            min={1}
            max={31}
            className='cc-input'
            value={rule.monthDay}
            onChange={(e) => setRule({ ...rule, monthDay: Number(e.target.value) || 1 })}
          />
        </label>
      ) : null}
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button type='submit' className='cc-btn' data-variant='accent' disabled={busy || invalid}>
          {submitLabel}
        </button>
        <button type='button' className='cc-btn' onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
