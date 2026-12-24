/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- scrollable table regions must be keyboard focusable (WCAG 2.1.1) */
import { PERIOD_KINDS, PERIOD_LABEL, type KeyNumber } from '@/server/command-center/key-numbers';
import { formatChange, formatValue } from './format';

/** The key numbers table. A number with no source says "No data" and why; it is never zero. */
export function KeyNumbersCard({ numbers }: { numbers: KeyNumber[] }) {
  return (
    <section className='cc-card' aria-labelledby='cc-numbers-title'>
      <header>
        <h2 id='cc-numbers-title'>Key numbers</h2>
        <span>America/Chicago · change is against the whole previous period</span>
      </header>
      <div className='cc-scroll' role='region' aria-label='Key numbers table' tabIndex={0}>
        <table className='cc-table'>
          <caption className='sr-only'>Key numbers for today, this week and this month</caption>
          <thead>
            <tr>
              <th scope='col'>Number</th>
              {PERIOD_KINDS.map((k) => (
                <th key={k} scope='col' className='num'>
                  {PERIOD_LABEL[k].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {numbers.map((n) => (
              <tr key={n.key}>
                <th scope='row' style={{ height: 'auto', padding: '0.375rem 0.75rem' }}>
                  <span style={{ color: 'var(--ds-text-primary)' }}>{n.label}</span>
                  <span className='cc-source'>{n.source}</span>
                </th>
                {PERIOD_KINDS.map((k) => {
                  const p = n.periods[k];
                  const change = formatChange(n.unit, p);
                  return (
                    <td key={k} className='num'>
                      {p.value === null ? (
                        <span className='cc-nodata'>No data</span>
                      ) : (
                        <>
                          <span className='cc-value'>{formatValue(n.unit, p.value)}</span>
                          {change ? (
                            <span className='cc-delta' data-dir={change.dir}>
                              {change.text} vs {PERIOD_LABEL[k].previous}
                            </span>
                          ) : (
                            <span className='cc-delta'>No comparison data</span>
                          )}
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
