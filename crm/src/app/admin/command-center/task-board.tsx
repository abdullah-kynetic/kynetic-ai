'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { LinkOption } from '@/server/command-center/link-options';
import type { Horizon, TaskView } from '@/server/command-center/types';
import {
  completeTaskAction,
  createTaskAction,
  deleteTaskAction,
  reorderTasksAction,
  updateTaskAction
} from './actions';
import { PRIORITY_LABEL, TaskFields, bodyOf, draftOf, emptyDraft, type TaskDraft } from './fields';

type Lists = Record<Horizon, TaskView[]> & { asOf: string };

const TITLES: Record<Horizon, string> = {
  today: 'Today',
  week: 'This week',
  month: 'This month'
};
const HORIZONS: Horizon[] = ['today', 'week', 'month'];
const TONE = { low: 'gray', normal: 'gray', high: 'orange', urgent: 'red' } as const;

const dueText = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });

export function TaskBoard({ lists, linkOptions }: { lists: Lists; linkOptions: LinkOption[] }) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();

  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    startTransition(async () => {
      const result = await fn();
      setMessage(result.ok ? '' : (result.message ?? 'That did not work.'));
      router.refresh();
    });

  return (
    <div className='grid gap-3'>
      {message ? (
        <p className='cc-error' role='alert'>
          {message}
        </p>
      ) : null}
      <div className='cc-lists'>
        {HORIZONS.map((h) => (
          <TaskList
            key={h}
            horizon={h}
            tasks={lists[h]}
            options={linkOptions}
            busy={pending}
            run={run}
          />
        ))}
      </div>
    </div>
  );
}

function TaskList({
  horizon,
  tasks,
  options,
  busy,
  run
}: {
  horizon: Horizon;
  tasks: TaskView[];
  options: LinkOption[];
  busy: boolean;
  run: (fn: () => Promise<{ ok: boolean; message?: string }>) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<TaskDraft>(emptyDraft);
  const overdue = tasks.filter((t) => t.overdue).length;

  const move = (index: number, by: -1 | 1) => {
    const ids = tasks.map((t) => t.id);
    const target = index + by;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    run(() => reorderTasksAction(horizon, ids));
  };

  return (
    <section className='cc-card' aria-labelledby={`cc-${horizon}-title`}>
      <header>
        <h2 id={`cc-${horizon}-title`}>
          {TITLES[horizon]}
          <span className='cc-count'>{tasks.length}</span>
          {overdue ? (
            <span className='cc-tag' data-tone='red' style={{ marginInlineStart: '0.5rem' }}>
              {overdue} overdue
            </span>
          ) : null}
        </h2>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          aria-expanded={adding}
          onClick={() => setAdding((v) => !v)}
        >
          {adding ? 'Close' : 'Add task'}
        </button>
      </header>
      {adding ? (
        <form
          className='cc-form'
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const result = await createTaskAction({
                ...bodyOf(draft, options),
                horizon,
                dueOn: draft.dueOn || null
              });
              if (result.ok) {
                setDraft(emptyDraft);
                setAdding(false);
              }
              return result;
            });
          }}
        >
          <TaskFields
            draft={draft}
            onChange={setDraft}
            options={options}
            idPrefix={`add-${horizon}`}
          />
          <div>
            <button
              type='submit'
              className='cc-btn'
              data-variant='accent'
              disabled={busy || !draft.title.trim()}
            >
              Add task
            </button>
          </div>
        </form>
      ) : null}
      {tasks.length === 0 ? (
        <p className='cc-empty'>Nothing here. Add a task to get started.</p>
      ) : (
        <ul className='cc-rows'>
          {tasks.map((t, i) => (
            <TaskRow
              key={t.id}
              task={t}
              options={options}
              busy={busy}
              run={run}
              first={i === 0}
              last={i === tasks.length - 1}
              onMove={(by) => move(i, by)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function TaskRow({
  task,
  options,
  busy,
  run,
  first,
  last,
  onMove
}: {
  task: TaskView;
  options: LinkOption[];
  busy: boolean;
  run: (fn: () => Promise<{ ok: boolean; message?: string }>) => void;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TaskDraft>(() => draftOf(task));
  const [horizon, setHorizon] = useState<Horizon>(task.horizon);
  // Shows the tick at once; the row leaves the list when the server answers.
  const [ticked, setTicked] = useState(false);

  if (editing)
    return (
      <li style={{ borderBottom: '1px solid var(--ds-border-light)' }}>
        <form
          className='cc-form'
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const result = await updateTaskAction(task.id, {
                ...bodyOf(draft, options),
                horizon,
                dueOn: draft.dueOn || null
              });
              if (result.ok) setEditing(false);
              return result;
            });
          }}
        >
          <TaskFields
            draft={draft}
            onChange={setDraft}
            options={options}
            idPrefix={`edit-${task.id}`}
            currentLink={task.link}
          />
          <label className='cc-label' htmlFor={`edit-${task.id}-list`}>
            List
            <select
              id={`edit-${task.id}-list`}
              className='cc-input'
              value={horizon}
              onChange={(e) => setHorizon(e.target.value as Horizon)}
            >
              {HORIZONS.map((h) => (
                <option key={h} value={h}>
                  {TITLES[h]}
                </option>
              ))}
            </select>
          </label>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type='submit'
              className='cc-btn'
              data-variant='accent'
              disabled={busy || !draft.title.trim()}
            >
              Save
            </button>
            <button type='button' className='cc-btn' onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button
              type='button'
              className='cc-btn'
              data-variant='danger'
              disabled={busy}
              onClick={() => {
                if (window.confirm('Remove this task? It stays in the change log.'))
                  run(() => deleteTaskAction(task.id));
              }}
            >
              Remove
            </button>
          </div>
        </form>
      </li>
    );

  return (
    <li className='cc-row' data-done='false'>
      <input
        type='checkbox'
        className='cc-check'
        checked={ticked}
        disabled={busy || ticked}
        aria-label={`Complete: ${task.title}`}
        onChange={() => {
          setTicked(true);
          run(async () => {
            const result = await completeTaskAction(task.id, true);
            if (!result.ok) setTicked(false);
            return result;
          });
        }}
      />
      <div style={{ minWidth: 0 }}>
        <div className='cc-title'>{task.title}</div>
        <div className='cc-meta'>
          {task.overdue ? (
            <span className='cc-tag' data-tone='red'>
              Overdue · {task.dueOn ? dueText(task.dueOn) : ''}
            </span>
          ) : task.dueOn ? (
            <span className='cc-tag'>Due {dueText(task.dueOn)}</span>
          ) : null}
          {task.priority !== 'normal' ? (
            <span className='cc-tag' data-tone={TONE[task.priority]}>
              {PRIORITY_LABEL[task.priority]}
            </span>
          ) : null}
          <span className='cc-tag' data-tone={task.owner.kind === 'agent' ? 'purple' : 'gray'}>
            {task.owner.kind === 'agent' ? `Agent: ${task.owner.agent}` : 'Me'}
          </span>
          {task.link ? (
            <span className='cc-tag' data-tone='blue'>
              {task.link.kind === 'client' ? 'Client' : 'Lead'}: {task.link.label}
            </span>
          ) : null}
          {task.repeating ? <span className='cc-tag'>Repeats</span> : null}
        </div>
        {task.notes ? (
          <p className='cc-muted' style={{ margin: '0.25rem 0 0', overflowWrap: 'anywhere' }}>
            {task.notes}
          </p>
        ) : null}
      </div>
      <div className='cc-actions'>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          aria-label={`Move up: ${task.title}`}
          disabled={busy || first}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          aria-label={`Move down: ${task.title}`}
          disabled={busy || last}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button
          type='button'
          className='cc-btn'
          data-variant='ghost'
          aria-label={`Edit: ${task.title}`}
          onClick={() => {
            setDraft(draftOf(task));
            setHorizon(task.horizon);
            setEditing(true);
          }}
        >
          Edit
        </button>
      </div>
    </li>
  );
}
