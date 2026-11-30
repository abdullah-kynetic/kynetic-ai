'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { addEstimate, type EstimateFormState } from './actions';

type Name = 'name' | 'phone' | 'number' | 'claim' | 'year' | 'make' | 'model' | 'insurer' | 'total';

export function EstimateForm() {
  const [state, action, pending] = useActionState<EstimateFormState, FormData>(addEstimate, {});
  const v = state.values ?? {};
  const field = (
    name: Name,
    label: string,
    props: {
      type?: string;
      inputMode?: 'numeric' | 'tel' | 'decimal';
      required?: boolean;
    } = {}
  ) => {
    const error = state.fieldErrors?.[name as keyof NonNullable<EstimateFormState['fieldErrors']>];
    return (
      <div className='grid gap-1.5'>
        <Label htmlFor={`est-${name}`}>{label}</Label>
        <Input
          id={`est-${name}`}
          name={name}
          defaultValue={v[name] ?? ''}
          autoComplete='off'
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `est-${name}-error` : undefined}
          {...props}
        />
        {error ? (
          <p id={`est-${name}-error`} className='text-destructive text-sm'>
            {error}
          </p>
        ) : null}
      </div>
    );
  };
  const select = (name: 'payment' | 'status', label: string, options: [string, string][]) => (
    <div className='grid gap-1.5'>
      <Label htmlFor={`est-${name}`}>{label}</Label>
      <select
        id={`est-${name}`}
        name={name}
        defaultValue={v[name] ?? options[0]![0]}
        className='border-input bg-background min-h-11 rounded-md border px-3 text-sm'
      >
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form
      action={action}
      className='bg-card grid max-w-xl gap-4 rounded-[var(--radius-card)] border p-4 sm:p-5'
    >
      {state.error ? (
        <p role='alert' className='text-destructive text-sm'>
          {state.error}
        </p>
      ) : null}
      <div className='grid gap-4 sm:grid-cols-2'>
        {field('number', 'Estimate number', { required: true })}
        {field('claim', 'Claim number (if any)')}
      </div>
      {field('name', 'Customer name', { required: true })}
      {field('phone', 'Phone', {
        type: 'tel',
        inputMode: 'tel',
        required: true
      })}
      <div className='grid gap-4 sm:grid-cols-3'>
        {field('year', 'Year', { inputMode: 'numeric' })}
        {field('make', 'Make')}
        {field('model', 'Model')}
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        {select('payment', 'Who pays', [
          ['out_of_pocket', 'Out-of-pocket'],
          ['insurance', 'Insurance']
        ])}
        {field('insurer', 'Insurance company (insurance only)')}
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        {field('total', 'Estimate total ($)', {
          inputMode: 'decimal',
          required: true
        })}
        {select('status', 'Status', [
          ['quoted', 'Quoted'],
          ['approved', 'Approved'],
          ['declined', 'Declined']
        ])}
      </div>
      <div className='flex items-center gap-3'>
        <Button type='submit' disabled={pending}>
          {pending ? 'Saving…' : 'Save estimate'}
        </Button>
        <p className='text-muted-foreground text-xs'>Nothing is sent to the customer.</p>
      </div>
    </form>
  );
}
