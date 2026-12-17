import { Skeleton } from '@/components/ui/skeleton';
import { SettingsPage } from '../settings-page';

export default function Loading() {
  return (
    <SettingsPage pageTitle='AI runs'>
      <p role='status' className='text-sm'>
        Loading AI runs...
      </p>
      <Skeleton className='h-10 w-full' />
      <Skeleton className='h-10 w-full' />
    </SettingsPage>
  );
}
