import { asAdmin } from '@/server/command-center/access';
import { listCompleted, listEvents } from '@/server/command-center/service';
import { commandCenterCaller } from '../caller';

export const dynamic = 'force-dynamic';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });

const ACTION: Record<string, string> = {
  create: 'added',
  update: 'edited',
  complete: 'completed',
  reopen: 'reopened',
  reorder: 'reordered a list',
  delete: 'removed',
  refill: 'refilled (repeating)',
  template_create: 'added a repeating task',
  template_update: 'edited a repeating task',
  template_delete: 'stopped a repeating task'
};

export default async function HistoryPage() {
  const caller = await commandCenterCaller();
  const { done, events } = await asAdmin(caller, async (tx) => ({
    done: await listCompleted(tx, { limit: 100 }),
    events: await listEvents(tx, { limit: 100 })
  }));
  return (
    <div className='cc'>
      <section className='cc-card' aria-labelledby='cc-done-title'>
        <header>
          <h2 id='cc-done-title'>
            Completed<span className='cc-count'>{done.length}</span>
          </h2>
          <span>Newest first, Chicago time</span>
        </header>
        {done.length === 0 ? (
          <p className='cc-empty'>Nothing completed yet.</p>
        ) : (
          <ul className='cc-rows'>
            {done.map((t) => (
              <li
                key={t.id}
                className='cc-row'
                data-done='true'
                style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}
              >
                <div>
                  <div className='cc-title'>{t.title}</div>
                  <div className='cc-meta'>
                    {t.repeating ? <span className='cc-tag'>Repeats</span> : null}
                    {t.link ? (
                      <span className='cc-tag' data-tone='blue'>
                        {t.link.kind === 'client' ? 'Client' : 'Lead'}: {t.link.label}
                      </span>
                    ) : null}
                  </div>
                </div>
                <span className='cc-muted'>
                  {t.doneAt ? when(t.doneAt) : ''} · {t.doneBy ?? 'unknown'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className='cc-card' aria-labelledby='cc-log-title'>
        <header>
          <h2 id='cc-log-title'>Change log</h2>
          <span>Every change, with who made it</span>
        </header>
        {events.length === 0 ? (
          <p className='cc-empty'>No changes yet.</p>
        ) : (
          <ul className='cc-rows'>
            {events.map((e) => (
              <li
                key={e.id}
                className='cc-row'
                style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}
              >
                <div>
                  <span
                    className='cc-tag'
                    data-tone={
                      e.actorKind === 'agent'
                        ? 'purple'
                        : e.actorKind === 'system'
                          ? 'gray'
                          : 'blue'
                    }
                  >
                    {e.actorKind === 'agent' ? `Agent: ${e.actorLabel}` : e.actorLabel}
                  </span>{' '}
                  {ACTION[e.action] ?? e.action}
                  {(e.after as { title?: string } | null)?.title
                    ? `: ${(e.after as { title: string }).title}`
                    : ''}
                </div>
                <span className='cc-muted'>{when(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
