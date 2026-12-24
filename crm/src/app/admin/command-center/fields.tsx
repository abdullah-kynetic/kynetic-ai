'use client';

import type { LinkOption } from '@/server/command-center/link-options';
import type { TaskView } from '@/server/command-center/types';

export type TaskDraft = {
  title: string;
  notes: string;
  priority: TaskView['priority'];
  /** '' means me, otherwise an agent name. */
  agent: string;
  /** '' means none, otherwise `kind:id`. */
  link: string;
  dueOn: string;
};

export const emptyDraft: TaskDraft = {
  title: '',
  notes: '',
  priority: 'normal',
  agent: '',
  link: '',
  dueOn: ''
};

export const PRIORITY_LABEL: Record<TaskView['priority'], string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent'
};

export function draftOf(
  t: Pick<TaskView, 'title' | 'notes' | 'priority' | 'owner' | 'link' | 'dueOn'>
): TaskDraft {
  return {
    title: t.title,
    notes: t.notes,
    priority: t.priority,
    agent: t.owner.kind === 'agent' ? t.owner.agent : '',
    link: t.link ? `${t.link.kind}:${t.link.id}` : '',
    dueOn: t.dueOn ?? ''
  };
}

/** The API shape of the draft, with the link label looked up from the options. */
export function bodyOf(d: TaskDraft, options: LinkOption[]) {
  const picked = d.link ? options.find((o) => `${o.kind}:${o.id}` === d.link) : undefined;
  return {
    title: d.title,
    notes: d.notes,
    priority: d.priority,
    owner: d.agent.trim()
      ? { kind: 'agent' as const, agent: d.agent.trim() }
      : { kind: 'me' as const },
    link: picked ? { kind: picked.kind, id: picked.id, label: picked.label } : null
  };
}

export function TaskFields({
  draft,
  onChange,
  options,
  idPrefix,
  withDue = true,
  currentLink
}: {
  draft: TaskDraft;
  onChange: (next: TaskDraft) => void;
  options: LinkOption[];
  idPrefix: string;
  withDue?: boolean;
  /** The task's saved link, kept in the menu even when it is no longer in the loaded options. */
  currentLink?: TaskView['link'];
}) {
  const set = (patch: Partial<TaskDraft>) => onChange({ ...draft, ...patch });
  const clients = options.filter((o) => o.kind === 'client');
  const leads = options.filter((o) => o.kind === 'lead');
  const extra =
    currentLink && !options.some((o) => o.kind === currentLink.kind && o.id === currentLink.id)
      ? currentLink
      : null;
  return (
    <>
      <label className='cc-label' htmlFor={`${idPrefix}-title`}>
        Title
        <input
          id={`${idPrefix}-title`}
          className='cc-input'
          value={draft.title}
          maxLength={200}
          required
          onChange={(e) => set({ title: e.target.value })}
        />
      </label>
      <div className='cc-form-grid'>
        <label className='cc-label' htmlFor={`${idPrefix}-priority`}>
          Priority
          <select
            id={`${idPrefix}-priority`}
            className='cc-input'
            value={draft.priority}
            onChange={(e) => set({ priority: e.target.value as TaskView['priority'] })}
          >
            {Object.entries(PRIORITY_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {withDue ? (
          <label className='cc-label' htmlFor={`${idPrefix}-due`}>
            Due date
            <input
              id={`${idPrefix}-due`}
              type='date'
              className='cc-input'
              value={draft.dueOn}
              onChange={(e) => set({ dueOn: e.target.value })}
            />
          </label>
        ) : null}
        <label className='cc-label' htmlFor={`${idPrefix}-owner`}>
          Owner
          <input
            id={`${idPrefix}-owner`}
            className='cc-input'
            placeholder='Me, or type an agent name'
            value={draft.agent}
            maxLength={40}
            onChange={(e) => set({ agent: e.target.value })}
          />
        </label>
        <label className='cc-label' htmlFor={`${idPrefix}-link`}>
          Linked to
          <select
            id={`${idPrefix}-link`}
            className='cc-input'
            value={draft.link}
            onChange={(e) => set({ link: e.target.value })}
          >
            <option value=''>Nothing</option>
            {extra ? (
              <option value={`${extra.kind}:${extra.id}`}>
                {extra.kind === 'client' ? 'Client' : 'Lead'}: {extra.label}
              </option>
            ) : null}
            {clients.length ? (
              <optgroup label='Clients'>
                {clients.map((o) => (
                  <option key={o.id} value={`client:${o.id}`}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {leads.length ? (
              <optgroup label='Leads'>
                {leads.map((o) => (
                  <option key={o.id} value={`lead:${o.id}`}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
      </div>
      <label className='cc-label' htmlFor={`${idPrefix}-notes`}>
        Notes
        <textarea
          id={`${idPrefix}-notes`}
          className='cc-input'
          value={draft.notes}
          maxLength={2000}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </label>
    </>
  );
}
