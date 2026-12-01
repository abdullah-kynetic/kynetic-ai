import { ShopPage } from '@/components/shop/shop-page';
import { Button } from '@/components/ui/button';
import { getAwaySettings, getToday } from '@/server/shop';
import { money, plural } from '../_lib/format';
import { shopContext } from '../_lib/context';
import { sendSummaryAction } from '../send-actions';
import { SendNotice } from '../send-notice';
import { AwayForm } from './away-form';

export const dynamic = 'force-dynamic';

export default async function AwayPage({
  searchParams
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const ctx = await shopContext();
  const { notice } = await searchParams;
  const [settings, today] = await Promise.all([getAwaySettings(ctx), getToday(ctx)]);
  const t = today.tiles;
  const lines = [
    `${plural(t.carsInShop, 'car')} in the shop.`,
    `${plural(t.newLeads, 'new lead')} waiting for a quote.`,
    `${plural(t.quotesWaiting, 'quote')} out with customers.`,
    `${plural(t.callsAnsweredWeek, 'call')} answered this week.`,
    `${money(t.moneyInWeekCents)} in this week.`
  ];
  return (
    <ShopPage ctx={ctx} title='Away mode' description='Close the shop and keep the phones covered.'>
      <p
        className='bg-surface-sunken rounded-[var(--radius-control)] p-3 text-sm'
        data-testid='away-status'
      >
        {settings.enabled
          ? `Away mode is on${settings.from && settings.until ? ` from ${settings.from} to ${settings.until}` : ''}. Calls and messages are held while these dates cover today.`
          : 'Away mode is off.'}
      </p>
      <AwayForm saved={settings} />
      <section
        aria-labelledby='summary'
        className='bg-card max-w-xl rounded-[var(--radius-card)] border p-4 sm:p-5'
      >
        <h2 id='summary' className='text-base font-medium'>
          Daily summary preview
        </h2>
        <p className='text-muted-foreground mt-1 text-sm'>
          This is what the summary would say today, from the shop&apos;s real numbers.
        </p>
        <ul className='mt-3 grid gap-1 text-sm' data-testid='summary-preview'>
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        <form action={sendSummaryAction} className='mt-3 grid gap-2'>
          <Button type='submit' variant='outline'>
            Send me this summary now
          </Button>
          <SendNotice notice={notice} />
        </form>
      </section>
    </ShopPage>
  );
}
