import { MoneyTabs } from '@/components/money/money-tabs';
import { HeadingLevelProvider } from '@/components/layout/heading-level';
import './print.css';

export default function MoneyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className='mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col gap-5 px-4 pt-2 pb-8 md:px-6 md:pt-4'>
      <header className='space-y-2'>
        <div data-print-hide>
          <h1 className='text-[22px]/[1.2] font-medium tracking-[-0.01em] md:text-[24px]/[1.2]'>
            Quotes and invoices
          </h1>
          <p className='text-muted-foreground mt-0.5 text-sm'>
            Price a job, bill it and see what has been paid.
          </p>
        </div>
        <MoneyTabs />
      </header>
      <HeadingLevelProvider value='h2'>{children}</HeadingLevelProvider>
    </div>
  );
}
