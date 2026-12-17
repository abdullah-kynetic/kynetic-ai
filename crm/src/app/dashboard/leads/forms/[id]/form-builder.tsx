'use client';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { definitionErrorText, publishProblemText } from '@/lib/forms/messages';
import { notify } from '@/lib/notify';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import { saveAndPublishFormAction, saveFormAction, type SaveFormInput } from '../actions';

// SPEC-5-01 section 10: the form builder. Fields in order, each with its label, kind, lead detail and
// whether it is required; consent boxes from the business's wordings; sites allowed to embed it.
// Show rules and spam settings are kept as they are (not edited here yet).

export type BuilderField = {
  /** Stable React key while editing; never saved. */
  uid?: string;
  key: string;
  type: string;
  label: string;
  helpText?: string;
  required: boolean;
  mapsTo: string | null;
  options?: { value: string; label: string }[];
  allowPdf?: boolean;
  maxFiles?: number;
  maxLength?: number;
};

export type BuilderProps = {
  formId: string;
  canEdit: boolean;
  publicUrl: string | null;
  initial: {
    name: string;
    successMessage: string;
    allowedEmbedOrigins: string[];
    fields: BuilderField[];
    consentKeys: string[];
    logic: unknown[];
    antispam: unknown;
  };
  version: number;
  isDraft: boolean;
  publishedVersion: number | null;
  wordings: { key: string; channel: string; version: number; text: string }[];
  fieldTypes: { value: string; label: string }[];
  mapsTo: { value: string; label: string }[];
};

const keyFrom = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 40) || 'field';

const optionsText = (o?: { label: string }[]) => (o ?? []).map((x) => x.label).join('\n');
const optionsFrom = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((label) => ({ value: keyFrom(label).slice(0, 100), label: label.slice(0, 120) }));

function cleanField(f: BuilderField) {
  const out: Record<string, unknown> = {
    key: f.key,
    type: f.type,
    label: f.label,
    required: f.required,
    mapsTo: f.mapsTo
  };
  if (f.helpText) out.helpText = f.helpText;
  if (f.maxLength) out.maxLength = f.maxLength;
  if (f.type === 'select' || f.type === 'multiselect') out.options = f.options ?? [];
  if (f.type === 'file') {
    if (f.allowPdf) out.allowPdf = true;
    if (f.maxFiles) out.maxFiles = f.maxFiles;
  }
  return out;
}

function FieldEditor({
  field,
  index,
  count,
  disabled,
  props,
  onChange,
  onMove,
  onRemove
}: {
  field: BuilderField;
  index: number;
  count: number;
  disabled: boolean;
  props: BuilderProps;
  onChange: (f: BuilderField) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const [options, setOptions] = useState(optionsText(field.options));
  const set = (patch: Partial<BuilderField>) => onChange({ ...field, ...patch });
  return (
    <li className='bg-card rounded-[var(--radius-card)] border p-4'>
      <fieldset disabled={disabled} className='grid gap-3 sm:grid-cols-2'>
        <legend className='mb-2 font-medium'>
          Field {index + 1}: {field.label || 'Untitled'}
        </legend>
        <div>
          <Label htmlFor={`${id}-label`}>Question</Label>
          <Input
            id={`${id}-label`}
            value={field.label}
            maxLength={120}
            onChange={(e) => set({ label: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor={`${id}-type`}>Kind of answer</Label>
          <NativeSelect
            id={`${id}-type`}
            value={field.type}
            onChange={(e) => set({ type: e.target.value })}
          >
            {props.fieldTypes.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor={`${id}-maps`}>Saves to the lead as</Label>
          <NativeSelect
            id={`${id}-maps`}
            value={field.mapsTo ?? ''}
            onChange={(e) => set({ mapsTo: e.target.value || null })}
          >
            <option value=''>Not saved to a lead detail</option>
            {props.mapsTo.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor={`${id}-key`}>Key</Label>
          <Input
            id={`${id}-key`}
            value={field.key}
            maxLength={40}
            aria-describedby={`${id}-key-h`}
            onChange={(e) => set({ key: e.target.value })}
          />
          <p id={`${id}-key-h`} className='text-muted-foreground mt-1 text-xs'>
            Lower case letters, numbers and underscores. Used in exports.
          </p>
        </div>
        <div className='sm:col-span-2'>
          <Label htmlFor={`${id}-help`}>Help text (optional)</Label>
          <Input
            id={`${id}-help`}
            value={field.helpText ?? ''}
            maxLength={300}
            onChange={(e) => set({ helpText: e.target.value || undefined })}
          />
        </div>
        {field.type === 'select' || field.type === 'multiselect' ? (
          <div className='sm:col-span-2'>
            <Label htmlFor={`${id}-options`}>Choices, one per line</Label>
            <Textarea
              id={`${id}-options`}
              value={options}
              onChange={(e) => {
                setOptions(e.target.value);
                set({ options: optionsFrom(e.target.value) });
              }}
            />
          </div>
        ) : null}
        {field.type === 'file' ? (
          <>
            <div className='flex min-h-11 items-center gap-2'>
              <Checkbox
                id={`${id}-pdf`}
                checked={field.allowPdf === true}
                onCheckedChange={(c) => set({ allowPdf: c === true || undefined })}
              />
              <Label htmlFor={`${id}-pdf`}>Also accept PDF files</Label>
            </div>
            <div>
              <Label htmlFor={`${id}-max`}>Most files (1 to 5)</Label>
              <Input
                id={`${id}-max`}
                type='number'
                min={1}
                max={5}
                value={field.maxFiles ?? 5}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  set({ maxFiles: n >= 1 && n < 5 ? Math.floor(n) : undefined });
                }}
              />
            </div>
          </>
        ) : null}
        <div className='flex min-h-11 items-center gap-2'>
          <Checkbox
            id={`${id}-req`}
            checked={field.required}
            onCheckedChange={(c) => set({ required: c === true })}
          />
          <Label htmlFor={`${id}-req`}>Required</Label>
        </div>
        <div className='flex flex-wrap gap-2 sm:col-span-2'>
          <Button
            type='button'
            variant='outline'
            disabled={index === 0}
            onClick={() => onMove(index - 1)}
            aria-label={`Move ${field.label || 'field'} up`}
          >
            Move up
          </Button>
          <Button
            type='button'
            variant='outline'
            disabled={index === count - 1}
            onClick={() => onMove(index + 1)}
            aria-label={`Move ${field.label || 'field'} down`}
          >
            Move down
          </Button>
          <Button
            type='button'
            variant='outline'
            disabled={count === 1}
            onClick={onRemove}
            aria-label={`Remove ${field.label || 'field'}`}
          >
            Remove
          </Button>
        </div>
      </fieldset>
    </li>
  );
}

export function FormBuilder(props: BuilderProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState(props.initial.name);
  const [success, setSuccess] = useState(props.initial.successMessage);
  const [origins, setOrigins] = useState(props.initial.allowedEmbedOrigins.join('\n'));
  const [fields, setFields] = useState<BuilderField[]>(() =>
    props.initial.fields.map((f, i) => ({ ...f, uid: `f${i}` }))
  );
  const [nextUid, setNextUid] = useState(props.initial.fields.length);
  const [consent, setConsent] = useState<string[]>(props.initial.consentKeys);
  const [problems, setProblems] = useState<string[]>([]);
  const [published, setPublished] = useState<number | null>(null);
  const disabled = !props.canEdit || pending;

  const input = (): SaveFormInput => ({
    formId: props.formId,
    name,
    successMessage: success,
    allowedEmbedOrigins: origins
      .split('\n')
      .map((o) => o.trim())
      .filter(Boolean),
    definition: {
      fields: fields.map(cleanField),
      logic: props.initial.logic,
      consent: {
        blocks: consent.map((k) => ({
          wordingKey: k,
          channel: props.wordings.find((w) => w.key === k)?.channel ?? 'sms'
        }))
      },
      antispam: props.initial.antispam
    }
  });

  const explain = (r: { error: { message: string; fieldErrors?: Record<string, string[]> } }) => {
    const fe = r.error.fieldErrors ?? {};
    const out: string[] = [];
    for (const [path, codes] of Object.entries(fe)) {
      for (const c of codes) {
        if (path === 'definition') out.push(publishProblemText(c));
        else if (path === 'allowedEmbedOrigins')
          out.push(
            c === 'too_many'
              ? 'Embed sites: list at most 10.'
              : 'Embed sites: each must look like https://www.example.com with nothing after it.'
          );
        else out.push(definitionErrorText(path, c));
      }
    }
    setProblems(out.length ? out : [r.error.message]);
  };

  const save = () =>
    start(async () => {
      setPublished(null);
      const r = await saveFormAction(input());
      if (!r.ok) return explain(r);
      setProblems([]);
      notify.success(`Draft saved as version ${r.version}`);
      router.refresh();
    });

  const publish = () =>
    start(async () => {
      const r = await saveAndPublishFormAction(input());
      if (!r.ok) {
        setPublished(null);
        return explain(r);
      }
      setProblems([]);
      setPublished(r.version);
      router.refresh();
    });

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(`${what} copied`);
    } catch {
      notify.error(`Could not copy the ${what.toLowerCase()}. Select it and copy it by hand.`);
    }
  };

  const embed = props.publicUrl
    ? `<iframe src="${props.publicUrl}" title="${name.replace(/"/g, '&quot;')}" style="width:100%;min-height:720px;border:0" loading="lazy"></iframe>`
    : '';
  const live = published ?? props.publishedVersion;

  return (
    <div className='grid gap-6'>
      {!props.canEdit ? (
        <p role='status' className='rounded-md border p-3 text-sm'>
          You can look at this form but not change it.
        </p>
      ) : null}

      <div aria-live='polite'>
        {problems.length ? (
          <div role='alert' className='border-destructive rounded-md border-2 p-4'>
            <p className='font-medium'>
              {problems.length === 1
                ? 'One thing needs fixing first'
                : `${problems.length} things need fixing first`}
            </p>
            <ul className='mt-2 list-disc pl-5 text-sm'>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {published ? (
          <p role='status' className='rounded-md border p-4 font-medium'>
            Published as version {published}
          </p>
        ) : null}
      </div>

      {live && props.publicUrl ? (
        <section
          aria-labelledby='share-h'
          className='bg-card rounded-[var(--radius-card)] border p-4'
        >
          <h2 id='share-h' className='font-medium'>
            Share this form
          </h2>
          <p className='mt-2 text-sm break-all'>
            <a className='underline' href={props.publicUrl} target='_blank' rel='noreferrer'>
              {props.publicUrl}
            </a>
          </p>
          <div className='mt-3 flex flex-wrap gap-2'>
            <Button type='button' variant='outline' onClick={() => copy(props.publicUrl!, 'Link')}>
              Copy link
            </Button>
            <Button type='button' variant='outline' onClick={() => copy(embed, 'Embed code')}>
              Copy embed code
            </Button>
          </div>
        </section>
      ) : null}

      <section aria-labelledby='about-h' className='grid gap-3'>
        <h2 id='about-h' className='font-medium'>
          About the form
        </h2>
        <fieldset disabled={disabled} className='grid gap-3 sm:grid-cols-2'>
          <div>
            <Label htmlFor='form-name'>Form name</Label>
            <Input
              id='form-name'
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor='form-success'>Message after sending</Label>
            <Input
              id='form-success'
              value={success}
              maxLength={300}
              onChange={(e) => setSuccess(e.target.value)}
            />
          </div>
        </fieldset>
      </section>

      <section aria-labelledby='fields-h' className='grid gap-3'>
        <h2 id='fields-h' className='font-medium'>
          Fields
        </h2>
        <ol className='grid gap-3'>
          {fields.map((f, i) => (
            <FieldEditor
              key={f.uid}
              field={f}
              index={i}
              count={fields.length}
              disabled={disabled}
              props={props}
              onChange={(nf) =>
                setFields(
                  fields.map((x, j) =>
                    j === i
                      ? {
                          ...nf,
                          key:
                            x.key === keyFrom(x.label) && nf.label !== x.label
                              ? keyFrom(nf.label)
                              : nf.key
                        }
                      : x
                  )
                )
              }
              onMove={(to) => {
                const next = [...fields];
                const [moved] = next.splice(i, 1);
                next.splice(to, 0, moved!);
                setFields(next);
              }}
              onRemove={() => setFields(fields.filter((_, j) => j !== i))}
            />
          ))}
        </ol>
        <div>
          <Button
            type='button'
            variant='outline'
            disabled={disabled || fields.length >= 40}
            onClick={() => {
              let key = 'question';
              for (let n = 2; fields.some((f) => f.key === key); n++) key = `question_${n}`;
              setFields([
                ...fields,
                {
                  uid: `f${nextUid}`,
                  key,
                  type: 'text',
                  label: 'New question',
                  required: false,
                  mapsTo: null
                }
              ]);
              setNextUid(nextUid + 1);
            }}
          >
            Add a field
          </Button>
        </div>
      </section>

      <section aria-labelledby='consent-h' className='grid gap-3'>
        <h2 id='consent-h' className='font-medium'>
          Consent boxes
        </h2>
        <p className='text-muted-foreground text-sm'>
          Each box shows unticked with its full wording. Visitors can send the form without ticking.
        </p>
        {props.wordings.length ? (
          <fieldset disabled={disabled} className='grid gap-2'>
            <legend className='sr-only'>Consent boxes on this form</legend>
            {props.wordings.map((w) => (
              <div key={w.key} className='flex items-start gap-2'>
                <Checkbox
                  id={`consent-${w.key}`}
                  className='mt-1'
                  checked={consent.includes(w.key)}
                  onCheckedChange={(c) =>
                    setConsent(
                      c === true ? [...consent, w.key] : consent.filter((k) => k !== w.key)
                    )
                  }
                />
                <Label htmlFor={`consent-${w.key}`} className='font-normal'>
                  <span className='font-medium'>
                    {w.channel.toUpperCase()} ({w.key}, version {w.version})
                  </span>
                  <span className='text-muted-foreground block text-sm'>{w.text}</span>
                </Label>
              </div>
            ))}
          </fieldset>
        ) : (
          <p className='text-sm'>
            No consent wordings yet. Kynetic adds them for your business; until then the form has no
            consent boxes.
          </p>
        )}
      </section>

      <section aria-labelledby='embed-h' className='grid gap-3'>
        <h2 id='embed-h' className='font-medium'>
          Sites that may show this form
        </h2>
        <fieldset disabled={disabled}>
          <Label htmlFor='form-origins'>
            One site per line, for example https://www.yourcompany.com
          </Label>
          <Textarea
            id='form-origins'
            value={origins}
            onChange={(e) => setOrigins(e.target.value)}
            aria-describedby='form-origins-h'
          />
          <p id='form-origins-h' className='text-muted-foreground mt-1 text-xs'>
            Leave it empty if the form is only used through its own link. Up to 10 sites.
          </p>
        </fieldset>
      </section>

      {props.canEdit ? (
        <div className='flex flex-wrap gap-2'>
          <Button type='button' variant='outline' disabled={pending} onClick={save}>
            {pending ? 'Saving' : 'Save draft'}
          </Button>
          <Button type='button' disabled={pending} onClick={publish}>
            {pending ? 'Publishing' : 'Publish'}
          </Button>
          <p className='text-muted-foreground w-full text-xs'>
            Editing version {props.version}
            {props.isDraft ? ' (draft)' : ''}.{' '}
            {live ? `Version ${live} is live.` : 'Nothing is live yet.'}
          </p>
        </div>
      ) : null}
    </div>
  );
}
