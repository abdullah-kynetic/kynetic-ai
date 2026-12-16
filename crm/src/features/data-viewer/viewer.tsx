/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- scrollable table regions must be keyboard focusable (WCAG 2.1.1) */
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import {
  FILTER_OPS,
  getRow,
  listRows,
  listViewerTables,
  listViews,
  viewerAccess,
  VIEWER_PAGE_SIZES,
  type ViewerPage,
  type ViewerRowDetail
} from '@/server/data-viewer';
import { AppError, ValidationError } from '@/server/errors';
import type { TenantContextInput } from '@/server/tenancy';
import { deleteViewAction, saveViewAction } from './actions';
import { encodeFilter, parseViewerParams, viewerHref, type ViewerSearch } from './params';
import type { ViewerScope } from './context';

const OP_LABEL: Record<(typeof FILTER_OPS)[number], string> = {
  eq: 'is',
  neq: 'is not',
  contains: 'contains',
  gt: 'greater than',
  gte: 'at least',
  lt: 'less than',
  lte: 'at most',
  is_null: 'is empty',
  not_null: 'is not empty'
};

function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined)
    return <span className='text-muted-foreground'>-</span>;
  if (typeof value === 'object')
    return (
      <details>
        <summary className='cursor-pointer text-xs underline underline-offset-2'>JSON</summary>
        <pre className='bg-muted mt-1 max-h-48 max-w-md overflow-auto rounded p-2 text-xs break-words whitespace-pre-wrap'>
          {JSON.stringify(value, null, 2)}
        </pre>
      </details>
    );
  const s = String(value);
  return <span className='break-words'>{s.length > 120 ? `${s.slice(0, 120)}...` : s}</span>;
}

/**
 * The safe data viewer (SPEC-O3): table list, sort, filter builder, column picker, saved views, row
 * drawer one hop out, and an audited CSV export. Read-only. State lives in the URL so a view is
 * shareable, and everything works without client JavaScript.
 */
export async function DataViewer({
  ctx,
  scope,
  basePath,
  search,
  tenantId
}: {
  ctx: TenantContextInput;
  scope: ViewerScope;
  basePath: string;
  search: ViewerSearch;
  tenantId?: string;
}) {
  const access = viewerAccess(ctx);
  const tables = listViewerTables(ctx);
  const { input, row } = parseViewerParams(search);
  const common = { tenant: tenantId };
  const inputFilters = input?.filters ?? [];
  let page: ViewerPage | null = null;
  let detail: ViewerRowDetail | null = null;
  let error: string | null = null;
  if (input && tables.some((t) => t.name === input.table)) {
    try {
      page = await listRows(ctx, input);
      if (row) detail = await getRow(ctx, input.table, row, { unmask: input.unmask });
    } catch (e) {
      error =
        e instanceof ValidationError
          ? 'One of the filters or options is not valid. Check the values and try again.'
          : e instanceof AppError
            ? 'You cannot open that table or row.'
            : 'Could not load this table. Try again.';
    }
  } else if (input) error = 'That table is not available.';
  const views = page && input ? await listViews(ctx, input.table).catch(() => []) : [];

  const state = (extra: Record<string, string | string[] | undefined | null> = {}) =>
    viewerHref(basePath, {
      ...common,
      table: input?.table,
      sort: input?.sort,
      dir: input?.dir === 'asc' ? 'asc' : undefined,
      q: input?.q,
      f: inputFilters.map(encodeFilter),
      cols: input?.columns?.join(','),
      limit: input?.limit === 50 ? undefined : String(input?.limit),
      unmask: input?.unmask ? '1' : undefined,
      ...extra
    });
  const stateQuery = state().split('?')[1] ?? '';
  const exportHref = viewerHref(`${basePath}/export`, {
    ...common,
    table: input?.table,
    sort: input?.sort,
    dir: input?.dir === 'asc' ? 'asc' : undefined,
    q: input?.q,
    f: inputFilters.map(encodeFilter),
    cols: input?.columns?.join(','),
    unmask: input?.unmask ? '1' : undefined
  });

  return (
    <div className='grid gap-4 lg:grid-cols-[14rem_1fr]'>
      <nav aria-label='Tables' className='lg:sticky lg:top-4 lg:self-start'>
        <ul className='flex flex-wrap gap-1 lg:flex-col'>
          {tables.map((t) => (
            <li key={t.name}>
              <Link
                href={viewerHref(basePath, { ...common, table: t.name })}
                aria-current={input?.table === t.name ? 'page' : undefined}
                className={`flex min-h-11 items-center rounded-md px-3 text-sm ${input?.table === t.name ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className='min-w-0 space-y-4'>
        {!input && (
          <p className='text-muted-foreground text-sm'>
            Pick a table to browse. This view is read-only.
          </p>
        )}
        {error && (
          <p role='alert' className='text-destructive text-sm'>
            {error}
          </p>
        )}
        {page && input && (
          <>
            <form
              method='get'
              action={basePath}
              role='search'
              className='grid gap-3 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-4'
            >
              {tenantId && <input type='hidden' name='tenant' value={tenantId} />}
              <input type='hidden' name='table' value={input.table} />
              <div className='grid gap-1.5'>
                <Label htmlFor='dv-q'>Search</Label>
                <Input
                  id='dv-q'
                  name='q'
                  defaultValue={input.q ?? ''}
                  autoComplete='off'
                  className='min-h-11'
                />
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='dv-sort'>Sort by</Label>
                <NativeSelect id='dv-sort' name='sort' defaultValue={page.sort} className='w-full'>
                  {page.sortable.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='dv-dir'>Order</Label>
                <NativeSelect id='dv-dir' name='dir' defaultValue={page.dir} className='w-full'>
                  <option value='desc'>Newest or highest first</option>
                  <option value='asc'>Oldest or lowest first</option>
                </NativeSelect>
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='dv-limit'>Rows per page</Label>
                <NativeSelect
                  id='dv-limit'
                  name='limit'
                  defaultValue={String(input.limit)}
                  className='w-full'
                >
                  {VIEWER_PAGE_SIZES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              {[0, 1, 2].map((i) => {
                const f = inputFilters[i];
                return (
                  <fieldset
                    key={i}
                    className='grid gap-1.5 sm:col-span-2 xl:col-span-4 xl:grid-cols-3'
                  >
                    <legend className='sr-only'>Filter {i + 1}</legend>
                    <NativeSelect
                      aria-label={`Filter ${i + 1} column`}
                      name={`fc${i}`}
                      defaultValue={f?.column ?? ''}
                      className='w-full'
                    >
                      <option value=''>No filter</option>
                      {page.columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </NativeSelect>
                    <NativeSelect
                      aria-label={`Filter ${i + 1} operator`}
                      name={`fo${i}`}
                      defaultValue={f?.op ?? 'contains'}
                      className='w-full'
                    >
                      {FILTER_OPS.map((o) => (
                        <option key={o} value={o}>
                          {OP_LABEL[o]}
                        </option>
                      ))}
                    </NativeSelect>
                    <Input
                      aria-label={`Filter ${i + 1} value`}
                      name={`fv${i}`}
                      defaultValue={f?.value ?? ''}
                      autoComplete='off'
                      className='min-h-11'
                    />
                  </fieldset>
                );
              })}
              <details className='sm:col-span-2 xl:col-span-4'>
                <summary className='min-h-11 cursor-pointer py-2 text-sm underline underline-offset-2'>
                  Choose columns
                </summary>
                <div className='flex flex-wrap gap-x-4 gap-y-1 py-2'>
                  {page.columns.map((c) => (
                    <label key={c.name} className='flex min-h-11 items-center gap-2 text-sm'>
                      <input
                        type='checkbox'
                        name='col'
                        value={c.name}
                        defaultChecked={!input.columns || input.columns.includes(c.name)}
                        className='size-5'
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </details>
              <div className='flex flex-wrap items-center gap-2 sm:col-span-2 xl:col-span-4'>
                <Button type='submit' className='min-h-11'>
                  Apply
                </Button>
                <Link
                  href={viewerHref(basePath, { ...common, table: input.table })}
                  className={buttonVariants({ variant: 'ghost' }) + ' min-h-11'}
                >
                  Clear
                </Link>
                {access.canExport && (
                  <a
                    href={exportHref}
                    className={buttonVariants({ variant: 'outline' }) + ' min-h-11'}
                  >
                    Export CSV (up to 10,000 rows)
                  </a>
                )}
                {access.canUnmask && (
                  <Link
                    href={state({ unmask: input.unmask ? undefined : '1', cursor: undefined })}
                    className={buttonVariants({ variant: 'outline' }) + ' min-h-11'}
                  >
                    {input.unmask ? 'Mask contact details' : 'Show contact details (audited)'}
                  </Link>
                )}
              </div>
            </form>

            <div className='flex flex-wrap items-center gap-3'>
              <form action={saveViewAction} className='flex items-center gap-2'>
                <input type='hidden' name='scope' value={scope} />
                <input type='hidden' name='tenant' value={tenantId ?? ''} />
                <input type='hidden' name='base' value={basePath} />
                <input type='hidden' name='state' value={stateQuery} />
                <Label htmlFor='dv-save' className='sr-only'>
                  Name this view
                </Label>
                <Input
                  id='dv-save'
                  name='name'
                  placeholder='Name this view'
                  required
                  maxLength={80}
                  className='min-h-11 w-48'
                />
                <Button type='submit' variant='outline' className='min-h-11'>
                  Save view
                </Button>
              </form>
              {views.length > 0 && (
                <ul aria-label='Saved views' className='flex flex-wrap gap-2'>
                  {views.map((v) => (
                    <li key={v.id} className='flex items-center gap-1'>
                      <Link
                        className='inline-flex min-h-11 items-center rounded-md border px-3 text-sm hover:bg-muted'
                        href={viewerHref(basePath, {
                          ...common,
                          table: input.table,
                          sort: v.config.sort,
                          dir: v.config.dir === 'asc' ? 'asc' : undefined,
                          q: v.config.q,
                          f: v.config.filters.map(encodeFilter),
                          cols: v.config.columns?.join(',')
                        })}
                      >
                        {v.name}
                      </Link>
                      <form action={deleteViewAction}>
                        <input type='hidden' name='scope' value={scope} />
                        <input type='hidden' name='tenant' value={tenantId ?? ''} />
                        <input type='hidden' name='base' value={basePath} />
                        <input type='hidden' name='table' value={input.table} />
                        <input type='hidden' name='id' value={v.id} />
                        <button
                          type='submit'
                          className='text-muted-foreground inline-flex min-h-11 items-center px-2 text-xs underline'
                        >
                          <span className='sr-only'>Delete view {v.name}</span>
                          Delete
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {page.masked && (
              <p className='text-muted-foreground text-xs'>
                Phone numbers, emails and addresses are masked.
              </p>
            )}
            {page.redacted.length > 0 && (
              <p className='text-muted-foreground text-xs'>
                Never shown here: {page.redacted.join(', ')}.
              </p>
            )}

            {page.rows.length === 0 ? (
              <p className='text-muted-foreground text-sm'>No rows match.</p>
            ) : (
              <div
                className='overflow-x-auto rounded-lg border'
                role='region'
                aria-label={`${page.label} rows`}
                tabIndex={0}
              >
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope='col'>Open</TableHead>
                      {page.columns.map((c) => (
                        <TableHead
                          key={c.name}
                          scope='col'
                          aria-sort={
                            page.sort === c.name
                              ? page.dir === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : undefined
                          }
                        >
                          {page.sortable.includes(c.name) ? (
                            <Link
                              className='inline-flex min-h-11 items-center underline-offset-2 hover:underline'
                              href={state({
                                sort: c.name,
                                dir: page.sort === c.name && page.dir === 'desc' ? 'asc' : 'desc',
                                cursor: undefined,
                                row: undefined
                              })}
                            >
                              {c.name}
                            </Link>
                          ) : (
                            c.name
                          )}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {page.rows.map((r) => (
                      <TableRow key={String(r.id)}>
                        <TableCell>
                          <Link
                            className='inline-flex min-h-11 items-center underline underline-offset-2'
                            href={state({ row: String(r.id) })}
                          >
                            Open<span className='sr-only'> row {String(r.id).slice(0, 8)}</span>
                          </Link>
                        </TableCell>
                        {page.columns.map((c) => (
                          <TableCell key={c.name} className='max-w-xs align-top'>
                            <Cell value={r[c.name]} />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {page.nextCursor && (
              <Link
                href={state({ cursor: page.nextCursor, row: undefined })}
                className='inline-flex min-h-11 items-center text-sm underline underline-offset-2'
              >
                Next page
              </Link>
            )}
          </>
        )}

        {detail && input && (
          <aside aria-label='Row detail' className='bg-card space-y-3 rounded-lg border p-4'>
            <div className='flex items-center justify-between gap-3'>
              <h2 className='text-base font-semibold'>
                {detail.label}{' '}
                <span className='text-muted-foreground text-xs font-normal'>
                  {String(detail.row.id)}
                </span>
              </h2>
              <Link
                href={state({ row: undefined })}
                className={buttonVariants({ variant: 'ghost' }) + ' min-h-11'}
              >
                Close
              </Link>
            </div>
            <dl className='grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm'>
              {detail.columns.map((c) => (
                <div key={c.name} className='contents'>
                  <dt className='text-muted-foreground'>{c.name}</dt>
                  <dd className='min-w-0'>
                    <Cell value={detail.row[c.name]} />
                  </dd>
                </div>
              ))}
            </dl>
            {detail.parents.length > 0 && (
              <div>
                <h3 className='text-sm font-medium'>Belongs to</h3>
                <ul className='text-sm'>
                  {detail.parents.map((p) => (
                    <li key={`${p.table}-${p.id}`}>
                      <Link
                        className='inline-flex min-h-11 items-center underline underline-offset-2'
                        href={viewerHref(basePath, { ...common, table: p.table, row: p.id })}
                      >
                        {p.label} ({p.via})
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {detail.related.length > 0 && (
              <div>
                <h3 className='text-sm font-medium'>Related rows</h3>
                <ul className='space-y-2 text-sm'>
                  {detail.related.map((g) => (
                    <li key={`${g.table}-${g.via}`}>
                      <p>
                        {g.label} via {g.via}: {g.more ? `${g.count}+` : g.count}
                      </p>
                      <ul className='ml-3'>
                        {g.rows.map((x) => (
                          <li key={x.id}>
                            <Link
                              className='inline-flex min-h-11 items-center underline underline-offset-2'
                              href={viewerHref(basePath, { ...common, table: g.table, row: x.id })}
                            >
                              {x.summary}{' '}
                              <span className='text-muted-foreground ml-2 text-xs'>
                                {x.id.slice(0, 8)}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
