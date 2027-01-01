import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { ClientsBoard } from './board';
import { ClientList } from './client-list';
import { loadClientRows } from './rows';

export const dynamic = 'force-dynamic';

type Search = Promise<{ view?: string; q?: string; health?: string; stage?: string }>;

/** Table is the default view; the lifecycle board is the secondary view (?view=board). */
export default async function ClientsPage({ searchParams }: { searchParams: Search }) {
  const { view, ...filters } = await searchParams;
  const board = view === 'board';
  const segment = (active: boolean) =>
    `inline-flex h-7 items-center rounded-md px-3 text-sm font-medium ${active ? 'bg-background text-foreground shadow-[var(--ds-shadow-light)]' : 'text-muted-foreground hover:text-foreground'}`;
  return (
    <div className='flex min-w-0 flex-col gap-4 ds:gap-2'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <nav
          aria-label='Clients view'
          className='bg-muted inline-flex items-center gap-0.5 rounded-lg border p-0.5'
        >
          <Link
            href='/admin/clients'
            aria-current={board ? undefined : 'page'}
            className={segment(!board)}
          >
            Table
          </Link>
          <Link
            href='/admin/clients?view=board'
            aria-current={board ? 'page' : undefined}
            className={segment(board)}
          >
            Board
          </Link>
        </nav>
        <Link href='/admin/clients/new' className={buttonVariants({ variant: 'default' })}>
          Onboard a client
        </Link>
      </div>
      {board ? <BoardView /> : <ClientList kind='operations' filters={filters} hideTitle />}
    </div>
  );
}

async function BoardView() {
  const { user, rows: allRows } = await loadClientRows();
  const rows = allRows.filter((r) => r.stage !== 'archived' && r.stage !== 'proposal');
  if (rows.length === 0) {
    return (
      <section className='bg-card space-y-3 rounded-xl border p-6'>
        <h2 className='font-medium'>No clients yet</h2>
        <p className='text-muted-foreground text-sm'>
          Onboard your first client and it will appear on this board.
        </p>
        <Link className='text-primary-text underline' href='/admin/clients/new'>
          Onboard a client
        </Link>
      </section>
    );
  }
  return (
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
  );
}
