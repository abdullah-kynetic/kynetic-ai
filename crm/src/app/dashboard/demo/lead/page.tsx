import { NotSentBadge } from '@/components/demo/not-sent-badge';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { withTenant } from '@/server/tenancy';
import { eq } from 'drizzle-orm';
import { messages } from '@/server/db/schema';
import { simulateLeadAction } from '../actions';
import { demoContext } from '../_lib/context';

export const dynamic = 'force-dynamic';

export default async function DemoLeadPage({
  searchParams
}: {
  searchParams: Promise<{ message?: string }>;
}) {
  const { ctx } = await demoContext();
  const id = (await searchParams).message;
  const drafted =
    id && /^[0-9a-f-]{36}$/i.test(id)
      ? await withTenant(ctx, async (tx) => {
          const [row] = await tx
            .select({ body: messages.body, to: messages.toAddress })
            .from(messages)
            .where(eq(messages.id, id))
            .limit(1);
          return row ?? null;
        })
      : null;
  return (
    <PageContainer
      pageTitle='New web lead'
      pageDescription='Simulate a form lead on the sample business. The first reply is drafted and never sent.'
    >
      <form action={simulateLeadAction}>
        <Button type='submit' className='min-h-11'>
          Simulate a form lead
        </Button>
      </form>
      {drafted ? (
        <section
          aria-labelledby='drafted'
          className='bg-card mt-4 rounded-[var(--radius-card)] border p-4'
          data-testid='drafted-reply'
        >
          <div className='flex items-center gap-2'>
            <h2 id='drafted' className='text-sm font-medium'>
              Drafted reply to {drafted.to}
            </h2>
            <NotSentBadge />
          </div>
          <p className='mt-2 text-sm'>{drafted.body}</p>
          <p className='text-muted-foreground mt-2 text-xs'>Drafted. Not sent: sending is off.</p>
        </section>
      ) : null}
    </PageContainer>
  );
}
