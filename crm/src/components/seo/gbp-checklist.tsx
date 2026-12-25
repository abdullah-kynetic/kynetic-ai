import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';
import { GBP_STATUSES } from '@/server/rank-grid';

// SPEC-SEO addendum. The Google Business Profile audit checklist. The owner reads it; a Kynetic admin changes
// it. Each item shows its status, a note, and who checked it and when.
export type GbpItemRow = {
  id: string;
  title: string;
  status: string;
  note: string;
  checkedAt: string | null;
  checkedByName: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  todo: 'To do',
  doing: 'Doing',
  done: 'Done',
  'n/a': 'Not applicable'
};

export function GbpChecklist({
  items,
  canWrite,
  saveAction,
  setupAction
}: {
  items: GbpItemRow[];
  canWrite: boolean;
  saveAction?: (f: FormData) => void | Promise<void>;
  setupAction?: () => void | Promise<void>;
}) {
  const applicable = items.filter((i) => i.status !== 'n/a');
  const done = applicable.filter((i) => i.status === 'done').length;
  return (
    <Card id='gbp-checklist'>
      <CardHeader>
        <CardTitle>Google Business Profile checklist</CardTitle>
        {items.length > 0 && (
          <p className='text-sm text-muted-foreground'>
            {done} of {applicable.length} items done
          </p>
        )}
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <div className='space-y-3'>
            <p>The Google Business Profile checklist has not been set up yet.</p>
            {canWrite && setupAction && (
              <form action={setupAction}>
                <Button type='submit'>Set up the checklist</Button>
              </form>
            )}
          </div>
        ) : (
          <ul className='space-y-4'>
            {items.map((item) => (
              <li key={item.id} className='space-y-2 border-b pb-4 last:border-b-0'>
                <p className='font-medium'>{item.title}</p>
                <p className='text-sm'>
                  <span
                    className='rounded-md border px-2 py-0.5 font-medium'
                    data-status={item.status}
                  >
                    {STATUS_LABEL[item.status] ?? item.status}
                  </span>
                  <span className='text-muted-foreground'>
                    {item.checkedAt
                      ? ` \u00b7 checked by ${item.checkedByName ?? 'Kynetic'} on ${item.checkedAt.slice(0, 10)}`
                      : ' \u00b7 not checked yet'}
                  </span>
                </p>
                {item.note && <p className='text-sm'>{item.note}</p>}
                {canWrite && saveAction && (
                  <form action={saveAction} className='flex flex-wrap items-end gap-2'>
                    <input type='hidden' name='id' value={item.id} />
                    <label className='text-sm'>
                      <span className='sr-only'>Status for {item.title}</span>
                      <NativeSelect
                        name='status'
                        defaultValue={item.status}
                        aria-label={`Status for ${item.title}`}
                      >
                        {GBP_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABEL[s]}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label className='min-w-48 flex-1 text-sm'>
                      <span className='sr-only'>Note for {item.title}</span>
                      <input
                        name='note'
                        defaultValue={item.note}
                        maxLength={2000}
                        placeholder='Note'
                        className='min-h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm'
                      />
                    </label>
                    <Button type='submit' variant='outline'>
                      Save
                    </Button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
