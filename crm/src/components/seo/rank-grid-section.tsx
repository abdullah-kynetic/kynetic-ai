import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import type { getRankGridOverview } from '@/server/rank-grid';
import { HEX_POINT_COUNTS, SQUARE_POINT_COUNTS } from '@/server/rank-grid/grid';
import { GbpChecklist } from './gbp-checklist';
import { RankGridHeatmap, RankGridStatsRow } from './rank-grid-heatmap';

// SPEC-SEO addendum. The rank grid card and the GBP checklist on the client's SEO page. Server component:
// the run picker is a plain GET form, so it works without client script. Admin forms post to server actions.
type Overview = Extract<Awaited<ReturnType<typeof getRankGridOverview>>, { enabled: true }>;
type Action = (f: FormData) => void | Promise<void>;

export const SAMPLE_LABEL =
  'Sample data. These ranks are made up to show how the map works. They are not measurements.';
const SOURCE_LABEL = {
  sample: 'Sample data',
  import: 'Imported file',
  paid: 'Paid lookup'
} as const;

const input = 'min-h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm';
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className='block space-y-1 text-sm'>
      <span className='font-medium'>{label}</span>
      {children}
    </label>
  );
}

function GridFields({ withPlaceId }: { withPlaceId?: boolean }) {
  return (
    <div className='grid gap-3 sm:grid-cols-2'>
      <Field label='Keyword'>
        <input
          name='keyword'
          required
          maxLength={120}
          placeholder='kitchen remodeling'
          className={input}
        />
      </Field>
      <Field label='Business name'>
        <input name='businessName' maxLength={160} className={input} />
      </Field>
      <Field label='Centre latitude'>
        <input name='lat' required inputMode='decimal' placeholder='33.1972' className={input} />
      </Field>
      <Field label='Centre longitude'>
        <input name='lng' required inputMode='decimal' placeholder='-96.6398' className={input} />
      </Field>
      <Field label='Layout'>
        <NativeSelect name='layout' defaultValue='hex:19' className='w-full'>
          {HEX_POINT_COUNTS.map((n) => (
            <option key={`h${n}`} value={`hex:${n}`}>
              Hexagon, {n} points
            </option>
          ))}
          {SQUARE_POINT_COUNTS.map((n) => (
            <option key={`s${n}`} value={`square:${n}`}>
              Square, {n} points
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label='Radius (miles)'>
        <input name='radiusMiles' required inputMode='decimal' defaultValue='3' className={input} />
      </Field>
      <Field label='Results checked per spot'>
        <input name='depth' inputMode='numeric' defaultValue='20' className={input} />
      </Field>
      {withPlaceId && (
        <Field label='Google place id (optional)'>
          <input name='placeId' maxLength={200} className={input} />
        </Field>
      )}
    </div>
  );
}

export function RankGridSection({
  data,
  basePath,
  canWrite,
  error,
  actions
}: {
  data: Overview;
  basePath: string;
  canWrite: boolean;
  error?: string;
  actions?: {
    sample: Action;
    importRun: Action;
    paid: Action;
    budget: Action;
    gbpSave: Action;
    gbpSetup: () => void | Promise<void>;
  };
}) {
  const sel = data.selected;
  const pts = data.points.map((p) => ({
    index: p.pointIndex,
    lat: p.lat,
    lng: p.lng,
    rank: p.rank,
    status: p.status as 'ranked' | 'not_found' | 'incomplete'
  }));
  return (
    <div className='space-y-4'>
      <Card id='rank-grid'>
        <CardHeader>
          <CardTitle>Local rank grid</CardTitle>
          <p className='text-sm text-muted-foreground'>
            How the business shows in Google Maps from spots all around it, not just one.
          </p>
        </CardHeader>
        <CardContent className='space-y-4'>
          {error && (
            <p role='alert' className='rounded-lg border border-destructive p-3 text-sm'>
              Could not save: {error}
            </p>
          )}
          {!sel ? (
            <p>No rank grid has been run yet.{canWrite ? ' Add one below.' : ''}</p>
          ) : (
            <>
              {sel.isSample && (
                <p
                  role='note'
                  className='rounded-lg border-2 border-dashed p-3 text-sm font-semibold'
                >
                  {SAMPLE_LABEL}
                </p>
              )}
              <form method='get' action={basePath} className='flex flex-wrap items-end gap-2'>
                <label className='min-w-60 flex-1 text-sm'>
                  <span className='font-medium'>Run</span>
                  <NativeSelect name='run' defaultValue={sel.id} className='w-full'>
                    {data.runs.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.ranOn} · {r.keyword} ·{' '}
                        {SOURCE_LABEL[r.source as keyof typeof SOURCE_LABEL] ?? r.source}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <Button type='submit' variant='outline'>
                  Show run
                </Button>
              </form>
              <p className='text-sm text-muted-foreground'>
                {sel.keyword} ·{' '}
                {sel.gridShape === 'custom'
                  ? 'imported layout'
                  : sel.gridShape === 'hex'
                    ? 'hexagon grid'
                    : 'square grid'}
                , {sel.pointCount} points, {Number(sel.radiusMiles)} mile radius · {sel.ranOn} ·{' '}
                {SOURCE_LABEL[sel.source as keyof typeof SOURCE_LABEL] ?? sel.source}
              </p>
              {sel.note && <p className='text-sm'>{sel.note}</p>}
              <RankGridStatsRow stats={sel.stats} />
              <p className='text-xs text-muted-foreground'>
                Average rank counts only the spots where the business was found. Shares count the
                spots that were fully checked.
              </p>
              {pts.length === 0 ? (
                <p>This run has no results yet.</p>
              ) : (
                <RankGridHeatmap
                  points={pts}
                  shape={sel.gridShape as 'hex' | 'square' | 'custom'}
                  center={{ lat: sel.centerLat, lng: sel.centerLng }}
                  keyword={sel.keyword}
                  isSample={sel.isSample}
                  stats={sel.stats}
                  depth={sel.depth}
                />
              )}
              <details>
                <summary className='min-h-11 cursor-pointer py-2 text-sm font-medium'>
                  Show every spot as a list
                </summary>
                <table className='mt-2 w-full text-sm'>
                  <thead>
                    <tr className='text-left'>
                      <th className='py-1 pr-2'>Spot</th>
                      <th className='py-1 pr-2'>Latitude</th>
                      <th className='py-1 pr-2'>Longitude</th>
                      <th className='py-1'>Rank</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pts.map((p) => (
                      <tr key={p.index} className='border-t'>
                        <td className='py-1 pr-2'>{p.index + 1}</td>
                        <td className='py-1 pr-2'>{p.lat.toFixed(5)}</td>
                        <td className='py-1 pr-2'>{p.lng.toFixed(5)}</td>
                        <td className='py-1'>
                          {p.status === 'incomplete' ? 'not checked' : (p.rank ?? 'not found')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          )}
        </CardContent>
      </Card>

      {canWrite && actions && (
        <Card id='rank-grid-admin'>
          <CardHeader>
            <CardTitle>Add a run (Kynetic team)</CardTitle>
          </CardHeader>
          <CardContent className='space-y-6'>
            <form action={actions.sample} className='space-y-3'>
              <h3 className='font-medium'>Sample data</h3>
              <p className='text-sm text-muted-foreground'>
                Makes made-up ranks to show the layout. No outside request is made.
              </p>
              <GridFields />
              <Button type='submit'>Make a sample run</Button>
            </form>
            <form action={actions.importRun} className='space-y-3 border-t pt-4'>
              <h3 className='font-medium'>Import a result file</h3>
              <p className='text-sm text-muted-foreground'>
                CSV with latitude, longitude and rank columns, JSON, or a legends-geogrid export.
                Upload a file or paste it.
              </p>
              <div className='grid gap-3 sm:grid-cols-2'>
                <Field label='Keyword (if the file has none)'>
                  <input name='keyword' maxLength={120} className={input} />
                </Field>
                <Field label='Business name'>
                  <input name='businessName' maxLength={160} className={input} />
                </Field>
                <Field label='Date of the check'>
                  <input name='ranOn' type='date' className={input} />
                </Field>
                <Field label='Search lane (legends-geogrid files with several)'>
                  <input name='lane' maxLength={200} className={input} />
                </Field>
              </div>
              <label className='flex min-h-11 items-center gap-2 text-sm'>
                <input type='checkbox' name='isSample' /> This file is sample data, not a real
                measurement
              </label>
              <Field label='File'>
                <input
                  name='file'
                  type='file'
                  accept='.csv,.json,text/csv,application/json'
                  className={input}
                />
              </Field>
              <Field label='Or paste the file text'>
                <textarea name='pasted' rows={5} className={`${input} py-2 font-mono`} />
              </Field>
              <Button type='submit'>Import</Button>
            </form>
            <div className='space-y-3 border-t pt-4'>
              <h3 className='font-medium'>Paid lookups</h3>
              <p className='text-sm text-muted-foreground'>
                Off by default. Each spot is one paid lookup. A run that would pass the limits below
                does not start.
              </p>
              <form action={actions.budget} className='flex flex-wrap items-end gap-3'>
                <label className='flex min-h-11 items-center gap-2 text-sm'>
                  <input
                    type='checkbox'
                    name='paidEnabled'
                    defaultChecked={data.budget?.paidEnabled}
                  />{' '}
                  Allow paid lookups for this client
                </label>
                <Field label='Most per run'>
                  <input
                    name='maxPerRun'
                    inputMode='numeric'
                    defaultValue={data.budget?.maxLookupsPerRun ?? 0}
                    className={input}
                  />
                </Field>
                <Field label='Most per month'>
                  <input
                    name='maxPerMonth'
                    inputMode='numeric'
                    defaultValue={data.budget?.maxLookupsPerMonth ?? 0}
                    className={input}
                  />
                </Field>
                <Button type='submit' variant='outline'>
                  Save limits
                </Button>
              </form>
              <p className='text-sm'>Used this month: {data.budget?.usedThisMonth ?? 0} lookups.</p>
              {data.budget?.paidProviderBlocker ? (
                <p className='text-sm text-muted-foreground'>
                  Paid runs are unavailable: {data.budget.paidProviderBlocker}
                </p>
              ) : (
                <form action={actions.paid} className='space-y-3'>
                  <GridFields withPlaceId />
                  <Button type='submit' variant='destructive'>
                    Run paid lookups
                  </Button>
                </form>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <GbpChecklist
        items={data.gbp.map((g) => ({
          id: g.id,
          title: g.title,
          status: g.status,
          note: g.note,
          checkedAt: g.checkedAt,
          checkedByName: g.checkedByName || null
        }))}
        canWrite={canWrite}
        saveAction={actions?.gbpSave}
        setupAction={actions?.gbpSetup}
      />
    </div>
  );
}
