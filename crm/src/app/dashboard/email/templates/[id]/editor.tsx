'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import {
  BLOCK_TYPES,
  contrastRatio,
  newBlock,
  type BlockType,
  type ColumnBlock,
  type TemplateBlock,
  type TemplateKind,
  type TemplateProblem
} from '@/server/email/template-blocks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  previewTemplateAction,
  saveTemplateAction,
  sendTestTemplateAction,
  uploadTemplateImageAction
} from '../actions';

// SPEC-6-05 section 10. The blocks column edits an ordered list held on this page; nothing is saved
// until Save, so a failed save keeps every change here. Each block is a native <details> (an
// accordion on a phone) with its own Move up, Move down and Delete buttons, so a keyboard alone can
// add, move and delete blocks (SPEC-6-05-A10). The preview is the server's render in a sandboxed
// iframe with scripts off.

type Initial = {
  id: string;
  version: number;
  name: string;
  kind: TemplateKind;
  subject: string;
  preheader: string;
  blocks: TemplateBlock[];
};

type Row = { key: number; block: TemplateBlock };

const TYPE_LABEL: Record<BlockType, string> = {
  heading: 'Heading',
  text: 'Text',
  image: 'Image',
  button: 'Button',
  divider: 'Divider',
  spacer: 'Spacer',
  columns2: 'Two columns',
  footer: 'Footer'
};

const ALT_MESSAGE = 'Add a description of this image';
const CONTRAST_MESSAGE =
  'These button colors are hard to read. Pick colors with more contrast (4.5 to 1 or more).';

// Keys start at 1 on the server and in the browser alike, so the drawn ids match after hydration.
const keyed = (blocks: TemplateBlock[]): Row[] => blocks.map((block, i) => ({ key: i + 1, block }));
const timeLabel = (iso: string) =>
  new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(iso));

function summaryOf(block: TemplateBlock): string {
  switch (block.type) {
    case 'heading':
    case 'text':
      return block.text.replace(/\s+/g, ' ').slice(0, 40);
    case 'button':
      return block.text;
    case 'image':
      return block.alt || 'no description yet';
    case 'spacer':
      return `${block.height} px`;
    default:
      return '';
  }
}

type FieldProps<B> = {
  id: string;
  block: B;
  disabled: boolean;
  onChange: (b: B) => void;
};

function HeadingFields({
  id,
  block,
  disabled,
  onChange
}: FieldProps<Extract<TemplateBlock, { type: 'heading' }>>) {
  return (
    <>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-text`}>Heading text</Label>
        <Input
          id={`${id}-text`}
          value={block.text}
          disabled={disabled}
          onChange={(e) => onChange({ ...block, text: e.target.value })}
        />
      </div>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-level`}>Size</Label>
        <NativeSelect
          id={`${id}-level`}
          value={String(block.level)}
          disabled={disabled}
          onChange={(e) => onChange({ ...block, level: e.target.value === '1' ? 1 : 2 })}
        >
          <option value='1'>Large</option>
          <option value='2'>Medium</option>
        </NativeSelect>
      </div>
    </>
  );
}

function TextFields({
  id,
  block,
  disabled,
  onChange
}: FieldProps<Extract<TemplateBlock, { type: 'text' }>>) {
  return (
    <div className='flex flex-col gap-1'>
      <Label htmlFor={`${id}-text`}>Text</Label>
      <Textarea
        id={`${id}-text`}
        aria-describedby={`${id}-text-hint`}
        value={block.text}
        disabled={disabled}
        onChange={(e) => onChange({ ...block, text: e.target.value })}
      />
      <p id={`${id}-text-hint`} className='text-muted-foreground text-sm'>
        Use **bold**, *italic* and [link text](https://example.com). Merge fields:{' '}
        {'{{first_name}}'}, {'{{business_name}}'}.
      </p>
    </div>
  );
}

function ImageFields({
  id,
  block,
  disabled,
  onChange
}: FieldProps<Extract<TemplateBlock, { type: 'image' }>>) {
  const missing = !block.alt.trim();
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    const form = new FormData();
    form.set('image', file);
    const r = await uploadTemplateImageAction(form);
    setUploading(false);
    if (r.ok) onChange({ ...block, src: r.url });
    else setUploadError(r.message);
  }
  return (
    <>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-file`}>Upload an image (PNG, JPEG or WebP, up to 2 MB)</Label>
        <Input
          id={`${id}-file`}
          type='file'
          accept='image/png,image/jpeg,image/webp'
          disabled={disabled || uploading}
          aria-describedby={uploadError ? `${id}-file-error` : undefined}
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {uploading ? <p className='text-muted-foreground text-sm'>Uploading…</p> : null}
        {uploadError ? (
          <p id={`${id}-file-error`} role='alert' className='text-sm text-destructive'>
            {uploadError}
          </p>
        ) : null}
      </div>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-src`}>Image address (https)</Label>
        <Input
          id={`${id}-src`}
          type='url'
          value={block.src}
          disabled={disabled}
          onChange={(e) => onChange({ ...block, src: e.target.value })}
        />
      </div>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-alt`}>Description of the image</Label>
        <Input
          id={`${id}-alt`}
          value={block.alt}
          disabled={disabled}
          aria-invalid={missing || undefined}
          aria-describedby={missing ? `${id}-alt-error` : undefined}
          onChange={(e) => onChange({ ...block, alt: e.target.value })}
        />
        {missing ? (
          <p id={`${id}-alt-error`} className='text-sm text-destructive'>
            {ALT_MESSAGE}
          </p>
        ) : null}
      </div>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-href`}>Link when tapped (optional)</Label>
        <Input
          id={`${id}-href`}
          type='url'
          value={block.href ?? ''}
          disabled={disabled}
          onChange={(e) => {
            const href = e.target.value;
            const next = { ...block };
            if (href) next.href = href;
            else delete next.href;
            onChange(next);
          }}
        />
      </div>
    </>
  );
}

function ButtonFields({
  id,
  block,
  disabled,
  onChange
}: FieldProps<Extract<TemplateBlock, { type: 'button' }>>) {
  const low = contrastRatio(block.color, block.textColor) < 4.5;
  return (
    <>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-label`}>Button text</Label>
        <Input
          id={`${id}-label`}
          value={block.text}
          disabled={disabled}
          onChange={(e) => onChange({ ...block, text: e.target.value })}
        />
      </div>
      <div className='flex flex-col gap-1'>
        <Label htmlFor={`${id}-url`}>Button link</Label>
        <Input
          id={`${id}-url`}
          type='url'
          value={block.url}
          disabled={disabled}
          onChange={(e) => onChange({ ...block, url: e.target.value })}
        />
      </div>
      <div className='flex flex-wrap gap-4'>
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${id}-color`}>Button color</Label>
          <input
            id={`${id}-color`}
            type='color'
            className='h-11 w-16 rounded-md border'
            value={block.color}
            disabled={disabled}
            onChange={(e) => onChange({ ...block, color: e.target.value })}
          />
        </div>
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${id}-text-color`}>Text color</Label>
          <input
            id={`${id}-text-color`}
            type='color'
            className='h-11 w-16 rounded-md border'
            value={block.textColor}
            disabled={disabled}
            onChange={(e) => onChange({ ...block, textColor: e.target.value })}
          />
        </div>
      </div>
      {low ? <p className='text-sm text-warning'>{CONTRAST_MESSAGE}</p> : null}
    </>
  );
}

function ColumnFields({ id, block, disabled, onChange }: FieldProps<ColumnBlock>) {
  switch (block.type) {
    case 'heading':
      return <HeadingFields id={id} block={block} disabled={disabled} onChange={onChange} />;
    case 'text':
      return <TextFields id={id} block={block} disabled={disabled} onChange={onChange} />;
    case 'image':
      return <ImageFields id={id} block={block} disabled={disabled} onChange={onChange} />;
    case 'button':
      return <ButtonFields id={id} block={block} disabled={disabled} onChange={onChange} />;
  }
}

function BlockFields({ id, block, disabled, onChange }: FieldProps<TemplateBlock>) {
  switch (block.type) {
    case 'heading':
    case 'text':
    case 'image':
    case 'button':
      return <ColumnFields id={id} block={block} disabled={disabled} onChange={onChange} />;
    case 'divider':
      return <p className='text-muted-foreground text-sm'>A thin line between sections.</p>;
    case 'spacer':
      return (
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${id}-height`}>Space in pixels (4 to 80)</Label>
          <Input
            id={`${id}-height`}
            type='number'
            min={4}
            max={80}
            className='w-32'
            value={block.height}
            disabled={disabled}
            onChange={(e) =>
              onChange({
                ...block,
                height: Math.min(80, Math.max(4, Number(e.target.value) || 4))
              })
            }
          />
        </div>
      );
    case 'columns2':
      return (
        <div className='grid gap-4 sm:grid-cols-2'>
          {(['left', 'right'] as const).map((side) => (
            <fieldset key={side} className='flex flex-col gap-3 rounded-md border p-3'>
              <legend className='px-1 text-sm font-medium'>
                {side === 'left' ? 'Left column' : 'Right column'}
              </legend>
              {block[side].map((inner, j) => (
                <ColumnFields
                  key={j}
                  id={`${id}-${side}-${j}`}
                  block={inner}
                  disabled={disabled}
                  onChange={(b) => {
                    const list = block[side].slice();
                    list[j] = b;
                    onChange({ ...block, [side]: list });
                  }}
                />
              ))}
            </fieldset>
          ))}
        </div>
      );
    case 'footer':
      return (
        <p className='text-muted-foreground text-sm'>
          Your business name, mailing address and an unsubscribe link. Marketing emails always keep
          it.
        </p>
      );
  }
}

const altMissing = (b: TemplateBlock) =>
  (b.type === 'image' && !b.alt.trim()) ||
  (b.type === 'columns2' &&
    [...b.left, ...b.right].some((x) => x.type === 'image' && !x.alt.trim()));

type Saved = {
  name: string;
  subject: string;
  preheader: string;
  blocks: string;
};

export function TemplateEditor({
  initial,
  canEdit,
  email
}: {
  initial: Initial;
  canEdit: boolean;
  email: string;
}) {
  const [rows, setRows] = useState<Row[]>(() => keyed(initial.blocks));
  const nextKey = useRef(initial.blocks.length + 1);
  const [name, setName] = useState(initial.name);
  const [subject, setSubject] = useState(initial.subject);
  const [preheader, setPreheader] = useState(initial.preheader);
  const [version, setVersion] = useState(initial.version);
  const [addType, setAddType] = useState<BlockType>('text');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    ok: boolean;
    text: string;
    detail?: string;
  } | null>(null);
  const [problems, setProblems] = useState<TemplateProblem[]>([]);
  const [testNote, setTestNote] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop');
  const [mode, setMode] = useState<'light' | 'dark'>('light');
  const [preview, setPreview] = useState<{
    html: string;
    width: number;
  } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const summaries = useRef(new Map<number, HTMLElement>());
  const [saved, setSaved] = useState<Saved>(() => ({
    name: initial.name,
    subject: initial.subject,
    preheader: initial.preheader,
    blocks: JSON.stringify(initial.blocks)
  }));

  const blocks = useMemo(() => rows.map((r) => r.block), [rows]);
  const blocksJson = useMemo(() => JSON.stringify(blocks), [blocks]);
  const dirty =
    name !== saved.name ||
    subject !== saved.subject ||
    preheader !== saved.preheader ||
    blocksJson !== saved.blocks;
  const footerLocked = initial.kind === 'marketing';

  // Debounced so typing does not render on every key.
  useEffect(() => {
    let live = true;
    const handle = setTimeout(async () => {
      try {
        const r = await previewTemplateAction({
          kind: initial.kind,
          subject,
          preheader,
          blocks,
          width,
          mode
        });
        if (!live) return;
        if (r.ok) {
          setPreview({ html: r.html, width: r.width });
          setPreviewError(null);
        } else {
          setPreviewError(r.problems[0]?.message ?? 'The preview could not be drawn.');
        }
      } catch {
        if (live) setPreviewError('The preview could not be drawn. Your changes are kept.');
      }
    }, 400);
    return () => {
      live = false;
      clearTimeout(handle);
    };
  }, [initial.kind, subject, preheader, blocks, width, mode]);

  // focus follows the block that moved or was added, once React has drawn it
  function focusLater(key: number | null) {
    if (key === null) return;
    setTimeout(() => summaries.current.get(key)?.focus(), 0);
  }

  const update = useCallback((key: number, block: TemplateBlock) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { key, block } : r)));
  }, []);

  function move(index: number, by: -1 | 1) {
    const to = index + by;
    if (to < 0 || to >= rows.length) return;
    const next = rows.slice();
    const [row] = next.splice(index, 1);
    next.splice(to, 0, row!);
    setRows(next);
    focusLater(row!.key);
  }

  function remove(index: number) {
    const next = rows.slice();
    next.splice(index, 1);
    const neighbour = next[Math.min(index, next.length - 1)];
    setRows(next);
    focusLater(neighbour?.key ?? null);
  }

  function add() {
    const row = { key: nextKey.current++, block: newBlock(addType) };
    const footerAt = rows.findIndex((r) => r.block.type === 'footer');
    const next = rows.slice();
    // new content goes above the footer, which stays last
    next.splice(footerAt === -1 ? next.length : footerAt, 0, row);
    setRows(next);
    focusLater(row.key);
  }

  async function save() {
    setSaving(true);
    setNotice(null);
    try {
      const r = await saveTemplateAction({
        id: initial.id,
        version,
        name,
        kind: initial.kind,
        subject,
        preheader,
        blocks
      });
      if (r.ok) {
        setVersion(r.version);
        setSavedAt(r.savedAt);
        setProblems([]);
        setSaved({ name, subject, preheader, blocks: blocksJson });
        setNotice({ ok: true, text: 'Saved' });
      } else {
        setProblems(r.problems);
        setNotice({ ok: false, text: r.message, detail: r.detail });
      }
    } catch {
      setNotice({
        ok: false,
        text: 'Could not save. Your changes are kept on this page.'
      });
    } finally {
      setSaving(false);
    }
  }

  async function sendTest() {
    setTestNote(null);
    const r = await sendTestTemplateAction(initial.id);
    setTestNote({ ok: r.ok, text: r.message });
  }

  const blockProblem = (i: number) =>
    problems.find((p) => p.code === 'image_alt_required' && p.index === i) ? ALT_MESSAGE : null;

  return (
    <div className='flex flex-col gap-6'>
      <section
        aria-labelledby='details-title'
        className='flex flex-col gap-4 rounded-[var(--radius-card)] border bg-card p-4'
      >
        <h2 id='details-title' className='text-lg font-medium'>
          Details
        </h2>
        <div className='grid gap-4 md:grid-cols-3'>
          <div className='flex flex-col gap-1'>
            <Label htmlFor='template-name'>Template name</Label>
            <Input
              id='template-name'
              value={name}
              disabled={!canEdit}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className='flex flex-col gap-1'>
            <Label htmlFor='template-subject'>Subject</Label>
            <Input
              id='template-subject'
              value={subject}
              disabled={!canEdit}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className='flex flex-col gap-1'>
            <Label htmlFor='template-preheader'>Preview text (optional)</Label>
            <Input
              id='template-preheader'
              value={preheader}
              disabled={!canEdit}
              onChange={(e) => setPreheader(e.target.value)}
            />
          </div>
        </div>
      </section>

      <div className='grid gap-6 lg:grid-cols-2'>
        <section aria-labelledby='blocks-title' className='flex min-w-0 flex-col gap-3'>
          <h2 id='blocks-title' className='text-lg font-medium'>
            Blocks
          </h2>
          <ol className='flex flex-col gap-3' aria-label='Email blocks'>
            {rows.map((row, i) => {
              const id = `block-${row.key}`;
              const label = `Block ${i + 1}: ${TYPE_LABEL[row.block.type]}`;
              const problem = blockProblem(i);
              const isLockedFooter = footerLocked && row.block.type === 'footer';
              return (
                <li key={row.key}>
                  <details open className='rounded-[var(--radius-card)] border bg-card'>
                    <summary
                      ref={(el) => {
                        if (el) summaries.current.set(row.key, el);
                        else summaries.current.delete(row.key);
                      }}
                      className='flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2 font-medium'
                    >
                      {label}
                      {summaryOf(row.block) ? (
                        <span className='text-muted-foreground truncate text-sm font-normal'>
                          {summaryOf(row.block)}
                        </span>
                      ) : null}
                    </summary>
                    <div className='flex flex-col gap-3 border-t p-4'>
                      <BlockFields
                        id={id}
                        block={row.block}
                        disabled={!canEdit}
                        onChange={(b) => update(row.key, b)}
                      />
                      {problem && !altMissing(row.block) ? (
                        <p className='text-sm text-destructive'>{problem}</p>
                      ) : null}
                      {canEdit ? (
                        <div className='flex flex-wrap gap-2'>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            aria-label={`Move up, block ${i + 1}`}
                            disabled={i === 0}
                            onClick={() => move(i, -1)}
                          >
                            Move up
                          </Button>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            aria-label={`Move down, block ${i + 1}`}
                            disabled={i === rows.length - 1}
                            onClick={() => move(i, 1)}
                          >
                            Move down
                          </Button>
                          <Button
                            type='button'
                            variant='destructive'
                            size='sm'
                            aria-label={`Delete, block ${i + 1}`}
                            disabled={isLockedFooter}
                            onClick={() => remove(i)}
                          >
                            Delete
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </details>
                </li>
              );
            })}
          </ol>
          {canEdit ? (
            <div className='flex flex-wrap items-end gap-2'>
              <div className='flex flex-col gap-1'>
                <Label htmlFor='add-block-type'>Block type</Label>
                <NativeSelect
                  id='add-block-type'
                  value={addType}
                  onChange={(e) => setAddType(e.target.value as BlockType)}
                >
                  {BLOCK_TYPES.filter(
                    (t) => t !== 'footer' || !rows.some((r) => r.block.type === 'footer')
                  ).map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Button type='button' variant='outline' onClick={add}>
                Add block
              </Button>
            </div>
          ) : null}
        </section>

        <section aria-labelledby='preview-title' className='flex min-w-0 flex-col gap-3'>
          <h2 id='preview-title' className='text-lg font-medium'>
            Preview
          </h2>
          <div className='flex flex-wrap gap-4'>
            <div role='group' aria-label='Preview width' className='flex gap-2'>
              {(['desktop', 'phone'] as const).map((w) => (
                <Button
                  key={w}
                  type='button'
                  variant={width === w ? 'default' : 'outline'}
                  aria-pressed={width === w}
                  onClick={() => setWidth(w)}
                >
                  {w === 'desktop' ? 'Desktop' : 'Phone'}
                </Button>
              ))}
            </div>
            <div role='group' aria-label='Preview colors' className='flex gap-2'>
              {(['light', 'dark'] as const).map((m) => (
                <Button
                  key={m}
                  type='button'
                  variant={mode === m ? 'default' : 'outline'}
                  aria-pressed={mode === m}
                  onClick={() => setMode(m)}
                >
                  {m === 'light' ? 'Light' : 'Dark'}
                </Button>
              ))}
            </div>
          </div>
          {previewError ? (
            <p role='status' className='text-sm text-destructive'>
              {previewError}
            </p>
          ) : null}
          {preview ? (
            <iframe
              title='Email preview'
              sandbox=''
              srcDoc={preview.html}
              className='h-[600px] w-full rounded-[var(--radius-card)] border bg-white'
              style={{ maxWidth: preview.width }}
            />
          ) : (
            <p className='text-muted-foreground text-sm'>Drawing the preview…</p>
          )}
        </section>
      </div>

      <section
        aria-label='Save'
        className='sticky bottom-0 -mx-4 flex flex-col gap-2 border-t bg-card p-4 sm:static sm:mx-0 sm:rounded-[var(--radius-card)] sm:border'
      >
        <div className='flex flex-wrap items-center gap-2'>
          {canEdit ? (
            <>
              <Button type='button' onClick={save} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              <Button type='button' variant='outline' onClick={sendTest} disabled={dirty || saving}>
                Send test to me
              </Button>
            </>
          ) : null}
          {savedAt && !dirty ? (
            <span className='rounded-full bg-muted px-3 py-1 text-sm'>
              Draft saved {timeLabel(savedAt)}
            </span>
          ) : null}
          {dirty && canEdit ? <span className='text-sm'>Unsaved changes</span> : null}
        </div>
        {canEdit ? (
          <p className='text-muted-foreground text-sm'>
            The test goes only to you at {email}. Save first; it sends the saved version.
          </p>
        ) : null}
        <div aria-live='polite'>
          {notice?.ok ? <p role='status'>{notice.text}</p> : null}
          {testNote ? (
            <p role='status' className={testNote.ok ? '' : 'text-destructive'}>
              {testNote.text}
            </p>
          ) : null}
        </div>
        {notice && !notice.ok ? (
          <div role='alert' className='text-sm text-destructive'>
            <p>{notice.text}</p>
            {notice.detail ? <p>{notice.detail}</p> : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
