'use client';

import { useState, useTransition } from 'react';
import type { ImportResult } from '@/server/outreach';
import { importCsvAction } from '../actions';

export function ImportForm() {
  const [csv, setCsv] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function onFile(file: File | undefined) {
    if (file) setCsv(await file.text());
  }
  function run(dryRun: boolean) {
    setError(null);
    start(async () => {
      const r = await importCsvAction(csv, startDate, dryRun);
      if (r.ok) setResult(r.result);
      else {
        setResult(null);
        setError(r.message);
      }
    });
  }

  return (
    <div className='space-y-3'>
      <input
        type='file'
        accept='.csv,text/csv'
        aria-label='CSV file'
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <textarea
        aria-label='CSV text'
        value={csv}
        onChange={(e) => setCsv(e.target.value)}
        rows={8}
        className='w-full rounded-md border p-2 font-mono text-xs'
        placeholder='Or paste CSV text here'
      />
      <label className='flex items-center gap-2 text-sm'>
        First touch due
        <input
          type='date'
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className='rounded-md border px-2 py-1'
        />
      </label>
      <div className='flex gap-2'>
        <button
          type='button'
          disabled={pending || !csv}
          onClick={() => run(true)}
          className='rounded-md border px-3 py-2 text-sm disabled:opacity-50'
        >
          Preview
        </button>
        <button
          type='button'
          disabled={pending || !csv || !result?.dryRun}
          onClick={() => run(false)}
          className='bg-primary text-primary-foreground rounded-md px-3 py-2 text-sm disabled:opacity-50'
        >
          Import
        </button>
      </div>
      {error && (
        <p role='alert' className='text-sm text-red-700'>
          {error}
        </p>
      )}
      {result && (
        <div className='space-y-2 text-sm' aria-live='polite'>
          <p>
            {result.dryRun ? 'Preview: ' : 'Imported: '}
            {result.added} to add, {result.skipped} skipped, {result.touches} touches scheduled.
          </p>
          {result.unknownColumns.length > 0 && (
            <p>Ignored columns: {result.unknownColumns.join(', ')}.</p>
          )}
          <ul className='space-y-1'>
            {result.rows
              .filter((r) => r.outcome === 'skipped')
              .map((r) => (
                <li key={r.line}>
                  Line {r.line}, {r.businessName || 'no name'}: {r.reason}
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}
