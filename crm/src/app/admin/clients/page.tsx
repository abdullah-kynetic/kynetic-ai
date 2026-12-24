import Link from 'next/link';
import { StatTiles } from '@/components/layout/stat-tiles';
import { buttonVariants } from '@/components/ui/button';
import { ClientsBoard } from './board';
import { loadClientRows } from './rows';

export const dynamic = 'force-dynamic';

export default async function ClientsBoardPage() {
  const { user, rows: allRows } = await loadClientRows();
  const rows = allRows.filter((r) => r.stage !== 'archived' && r.stage !== 'proposal');
  const count = (stage: string) => rows.filter((r) => r.stage === stage).length;
  const stats = [
    { label: 'Building', value: count('building') },
    { label: 'Testing', value: count('testing') },
    { label: 'Live', value: count('live') },
    { label: 'At risk', value: count('at_risk') },
    { label: 'Churned', value: count('churned') }
  ];
  return (
    <div className='flex min-w-0 flex-col gap-6 ds:gap-2'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-muted-foreground text-[15px] ds:text-[13px]'>
          {rows.length === 0
            ? 'No clients yet.'
            : `${rows.length} ${rows.length === 1 ? 'client' : 'clients'} across the lifecycle`}
        </p>
        <Link href='/admin/clients/new' className={buttonVariants({ variant: 'default' })}>
          Onboard a client
        </Link>
      </div>
      <StatTiles label='Clients in numbers' tiles={stats} />
      {rows.length === 0 ? (
        <section className='bg-card space-y-3 rounded-xl border p-6'>
          <h2 className='font-medium'>No clients yet</h2>
          <p className='text-muted-foreground text-sm'>
            Onboard your first client and it will appear on this board.
          </p>
          <Link className='text-primary underline' href='/admin/clients/new'>
            Onboard a client
          </Link>
        </section>
      ) : (
        <ClientsBoard
          canMove={user.kyneticRole === 'admin'}
          initialCards={rows.map((row) => ({
            id: row.tenantId,
            name: row.name,
            plan: `${row.plan}${row.pricingTier ? ` ${row.pricingTier}` : ''}`,
            health: `${row.healthScore}`,
            stage: row.stage,
            locked: row.locked
          }))}
        />
      )}
    </div>
  );
}
