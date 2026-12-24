'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { AgentTokenSummary } from '@/server/command-center/agent-auth';
import { issueAgentTokenAction, revokeAgentTokenAction } from '../actions';

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-US', {
        timeZone: 'America/Chicago',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      })
    : 'Never';

export function AgentPanel({ tokens }: { tokens: AgentTokenSummary[] }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();

  return (
    <div className='cc'>
      <section className='cc-card' aria-labelledby='cc-agent-title'>
        <header>
          <h2 id='cc-agent-title'>Agent access</h2>
          <span>One token per agent · tasks only</span>
        </header>
        <div className='cc-body' style={{ display: 'grid', gap: '0.75rem' }}>
          <p className='cc-muted' style={{ margin: 0 }}>
            An agent calls <code>/api/command-center/tasks</code> with{' '}
            <code>Authorization: Bearer</code> and its token. The token reaches this task list and
            nothing else. Every change an agent makes is logged under its name. The token is shown
            once, when you make it.
          </p>
          <form
            style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap' }}
            onSubmit={(e) => {
              e.preventDefault();
              setToken(null);
              startTransition(async () => {
                const result = await issueAgentTokenAction(name);
                if (result.ok) {
                  setToken(result.token);
                  setName('');
                  setMessage('');
                } else setMessage(result.message);
                router.refresh();
              });
            }}
          >
            <label className='cc-label' htmlFor='cc-agent-name' style={{ minWidth: '14rem' }}>
              Agent name
              <input
                id='cc-agent-name'
                className='cc-input'
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button
              type='submit'
              className='cc-btn'
              data-variant='accent'
              disabled={pending || !name.trim()}
            >
              Issue token
            </button>
          </form>
          {message ? (
            <p className='cc-error' role='alert'>
              {message}
            </p>
          ) : null}
          {token ? (
            <div
              role='status'
              className='cc-form'
              style={{ border: '1px solid var(--ds-border-medium)', borderRadius: '0.5rem' }}
            >
              <strong>Copy this token now. It will not be shown again.</strong>
              <input
                className='cc-input'
                readOnly
                value={token}
                aria-label='New agent token'
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
          ) : null}
        </div>
        {tokens.length === 0 ? (
          <p className='cc-empty'>No agent tokens yet.</p>
        ) : (
          <ul className='cc-rows'>
            {tokens.map((t) => (
              <li
                key={t.id}
                className='cc-row'
                style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}
              >
                <div>
                  <div className='cc-title'>{t.agentName}</div>
                  <div className='cc-meta'>
                    <span className='cc-tag' data-tone={t.revokedAt ? 'red' : 'green'}>
                      {t.revokedAt ? 'Revoked' : 'Live'}
                    </span>
                    <span className='cc-tag'>Scope: {t.scopes.join(', ')}</span>
                    <span className='cc-muted'>Last used: {when(t.lastUsedAt)}</span>
                  </div>
                </div>
                {!t.revokedAt ? (
                  <button
                    type='button'
                    className='cc-btn'
                    data-variant='danger'
                    disabled={pending}
                    onClick={() => {
                      if (!window.confirm(`Revoke the token for ${t.agentName}?`)) return;
                      startTransition(async () => {
                        const result = await revokeAgentTokenAction(t.id);
                        setMessage(result.ok ? '' : result.message);
                        router.refresh();
                      });
                    }}
                  >
                    Revoke
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
